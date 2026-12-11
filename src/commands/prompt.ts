/**
 * `clauctl prompt` — submit input and stream the turn it causes
 * (docs/specs/prompt-parity.md), rendered by exactly the machinery tail uses.
 * The observation stream is subscribed before the input is submitted (a fast
 * turn cannot be missed), submission happens on a separate short-lived
 * socket connection, and output plus `--until` evaluation are gated on the
 * `userMessageDequeued` event carrying the acceptance receipt's queue id —
 * so a busy agent's unrelated activity is not mistaken for our turn.
 * `/compact` bypasses the queue model (the receipt is undefined), so its
 * stream runs ungated.
 *
 * Settlement: condition met → flush and exit 0; `--timeout` expiry →
 * UntilTimeoutError (exit 3, like wait — prompt has a condition it failed to
 * reach); stream close before the condition is met → exit 1 (the daemon
 * dying mid-prompt is not conclusive success, unlike tail's dormancy
 * reading); stopped on a permission ask → StoppedOnAskError (exit 4), or
 * QueuedBehindAskError (exit 5) once our prompt is queued behind it, and
 * when it already holds at subscription the prompt is not submitted
 * (docs/specs/permission-cli.md). `-d`/`--detach` preserves
 * fire-and-forget: submit, print nothing (the receipt is internal), exit 0;
 * `--no-query` implies it.
 */

import { parseEntryId, type EntryId } from "../core/ids.ts";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type {
  ContentBlockParam,
  ImageBlockParam,
} from "@anthropic-ai/sdk/resources";
import { EventFormatter } from "../format/events.ts";
import { DEFAULT_MESSAGE_FORMAT_OPTIONS } from "../format/messages.ts";
import type { MessageFormatOptions, TailRecord } from "../format/types.ts";
import { DEFAULT_SOURCE } from "../view/presentation-policy/index.ts";
import { policyFromFlags, showFlags } from "./show-flag.ts";
import { entrySink } from "./entry-sink.ts";
import {
  booleanFlag,
  commandOneTarget,
  completeChoices,
  enumFlag,
  parsedFlag,
  secondsFlag,
  stringArg,
  variadicStringFlag,
  type InferFlags,
} from "../core/generated/cli.ts";
import { SOCKET_CONNECT_DEADLINE_MS } from "../core/generated/constants.ts";
import { runStream } from "../core/generated/streaming/driver.ts";
import { oneTarget, type CommandContext } from "../core/generated/targets.ts";
import {
  secondsToTimerMs,
  UntilTimeoutError,
  type UntilCondition,
} from "../core/generated/until-engine.ts";
import { readStdin } from "../core/generated/read-input.ts";
import { UsageError } from "../core/generated/util.ts";
import { ensureAgentRunning } from "./lifecycle.ts";
import { agentSocketPath, type AgentRecord } from "../core/registry.ts";
import { connectWithRetry } from "../core/protocol-client/index.ts";
import type { AgentEvent } from "../core/protocol/index.ts";
import { UntilSettlement } from "./tail.ts";
import {
  parseUntilCondition,
  UNTIL_COMPLETIONS,
  UNTIL_USAGE,
  untilMetByEvent,
  untilQuietMs,
} from "../core/until.ts";
import { isStoppedOnAsk } from "../core/agent-state/index.ts";
import {
  QueuedBehindAskError,
  StoppedOnAskError,
  untilStopReason,
  type UntilStopReason,
} from "./stopped-on-ask.ts";

const PROMPT_TYPES = ["messages", "entries", "events"] as const;

const PRIORITIES = ["now", "next", "later"] as const;

const promptFlags = {
  type: enumFlag("Stream type (default messages)", PROMPT_TYPES),
  json: booleanFlag("Emit canonical JSONL instead of formatted text"),
  ...showFlags,
  until: parsedFlag(
    `Stream until ${UNTIL_USAGE} (default input-needed)`,
    parseUntilCondition,
    "cond",
    completeChoices(UNTIL_COMPLETIONS),
  ),
  timeout: secondsFlag(),
  detach: booleanFlag("Submit and exit without streaming"),
  priority: enumFlag("Queue placement (now|next|later)", PRIORITIES),
  image: variadicStringFlag("Attach an image file (repeatable)", "path"),
  noQuery: booleanFlag(
    "Append to the transcript without triggering a turn (implies --detach)",
  ),
};

type PromptFlags = InferFlags<typeof promptFlags>;

type ImageMediaType = ImageBlockParam["source"] extends infer S
  ? S extends { media_type: infer M }
    ? M
    : never
  : never;

const IMAGE_MEDIA_TYPES: Record<string, ImageMediaType> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

async function imageBlock(path: string): Promise<ImageBlockParam> {
  const mediaType = IMAGE_MEDIA_TYPES[extname(path).toLowerCase()];
  if (mediaType === undefined) {
    throw new UsageError(
      `--image ${path}: unsupported extension (expected ` +
        `${Object.keys(IMAGE_MEDIA_TYPES).join("|")})`,
    );
  }
  const data = (await readFile(path)).toString("base64");
  return {
    type: "image",
    source: { type: "base64", media_type: mediaType, data },
  };
}

/** Opens a short-lived connection, submits, and returns the acceptance
 *  receipt's id (the message's stamped uuid) — undefined for `/compact`,
 *  which bypasses the queue model. The daemon is ours, so a malformed
 *  receipt is an internal error. */
async function submitPrompt(
  agent: AgentRecord,
  flags: PromptFlags,
  text: string,
): Promise<EntryId | undefined> {
  const images = await Promise.all(flags.image.map(imageBlock));
  const content: string | ContentBlockParam[] =
    images.length === 0 ? text : [...images, { type: "text", text }];
  const client = await connectWithRetry(
    agentSocketPath(agent.agentDir),
    SOCKET_CONNECT_DEADLINE_MS,
  );
  try {
    const data = await client.request({
      type: "prompt",
      content,
      ...(flags.priority !== undefined && { priority: flags.priority }),
      ...(flags.noQuery && { shouldQuery: false }),
    });
    if (data === undefined) {
      return undefined;
    }
    const id = (data as { id?: unknown }).id;
    const promptEntryId = typeof id === "string" ? parseEntryId(id) : undefined;
    if (promptEntryId === undefined) {
      throw new Error(`malformed prompt receipt: ${JSON.stringify(data)}`);
    }
    return promptEntryId;
  } finally {
    client.close();
  }
}

/** Whether this event announces the dequeue of our own message. */
function opensGate(event: AgentEvent, promptId: EntryId | undefined): boolean {
  return (
    promptId !== undefined &&
    event.kind === "userMessageDequeued" &&
    event.entryIds.includes(promptId)
  );
}

/** Messages/entries leg: the agent event stream's `sessionEntry`s through
 *  EntrySink + UntilSettlement, output and condition checks gated by a
 *  closure boolean flipped by our dequeue event. `submitPromptFn` is
 *  deferred until after the subscription is established, so the dequeue
 *  cannot be missed. The gate starts open when it returns no receipt (the
 *  `/compact` path). */
async function promptLive(
  context: CommandContext,
  agent: AgentRecord,
  type: "messages" | "entries",
  json: boolean,
  formatOptions: MessageFormatOptions,
  submitPromptFn: () => Promise<EntryId | undefined>,
  condition: UntilCondition,
  timeoutMs: number | undefined,
): Promise<void> {
  const client = await connectWithRetry(
    agentSocketPath(agent.agentDir),
    SOCKET_CONNECT_DEADLINE_MS,
  );
  const sink = entrySink(context, type, json, formatOptions);
  const settlement = new UntilSettlement(condition);
  let promptId: EntryId | undefined;
  let gateOpen = false;
  let stoppedBeforeGate = false;
  try {
    const { outcome, state } = await Promise.race([
      runStream(
        {
          subscribe: async () => {
            const subscription = await client.subscribe();
            if (!isStoppedOnAsk(subscription.seed)) {
              promptId = await submitPromptFn();
              gateOpen = promptId === undefined;
            }
            return subscription;
          },
        },
        {
          // The seed predates our submission by construction: the turn we
          // caused is ahead of it, so the condition is never met at the
          // seed. Stopped on an ask, nothing was submitted.
          onSeed: (seed) => {
            stoppedBeforeGate = isStoppedOnAsk(seed);
            return stoppedBeforeGate;
          },
          onEvent: (event, state) => {
            if (!gateOpen) {
              gateOpen = opensGate(event, promptId);
              stoppedBeforeGate = !gateOpen && isStoppedOnAsk(state);
              return stoppedBeforeGate;
            }
            if (event.kind === "sessionEntry") {
              sink.push(event.entry);
            }
            return settlement.observe(event, state);
          },
          quietMs: untilQuietMs(condition),
        },
        timeoutMs,
      ),
      settlement.expiry,
    ]);
    if (stoppedBeforeGate) {
      throw promptId === undefined
        ? new StoppedOnAskError(state)
        : new QueuedBehindAskError(state);
    }
    if (outcome === "closed") {
      throw new Error("stream closed before condition met");
    }
    if (outcome === "timeout") {
      throw new UntilTimeoutError(
        `condition not met within ${timeoutMs! / 1000}s`,
      );
    }
    sink.end();
    settlement.throwIfStoppedOnAsk();
  } finally {
    settlement.dispose();
    client.close();
  }
}

/** Events leg: a plain socket subscription with the same gate. No seed
 *  snapshot and no cursor — the window opens at our dequeue event, inclusive
 *  (`tail --type events` is the snapshot-bearing surface). */
async function promptEvents(
  context: CommandContext,
  agent: AgentRecord,
  json: boolean,
  formatOptions: MessageFormatOptions,
  submitPromptFn: () => Promise<EntryId | undefined>,
  condition: UntilCondition,
  timeoutMs: number | undefined,
): Promise<void> {
  const client = await connectWithRetry(
    agentSocketPath(agent.agentDir),
    SOCKET_CONNECT_DEADLINE_MS,
  );
  const formatter = json ? undefined : new EventFormatter(formatOptions);
  const write = (record: TailRecord): void => {
    const text =
      formatter === undefined
        ? `${JSON.stringify(record)}\n`
        : formatter.push(record);
    if (text !== "") {
      context.process.stdout.write(text);
    }
  };
  let promptId: EntryId | undefined;
  let gateOpen = false;
  let stopReason: UntilStopReason;
  try {
    const { outcome, state } = await runStream(
      {
        subscribe: async () => {
          const subscription = await client.subscribe();
          if (!isStoppedOnAsk(subscription.seed)) {
            promptId = await submitPromptFn();
            gateOpen = promptId === undefined;
          }
          return subscription;
        },
      },
      {
        onSeed: (seed) => {
          stopReason = untilStopReason(false, seed);
          return stopReason !== undefined;
        },
        onEvent: (event, state) => {
          if (!gateOpen) {
            if (!opensGate(event, promptId)) {
              stopReason = untilStopReason(false, state);
              return stopReason !== undefined;
            }
            gateOpen = true;
          }
          write({ event });
          stopReason = untilStopReason(
            untilMetByEvent(condition, event, state),
            state,
          );
          return stopReason !== undefined;
        },
        quietMs: untilQuietMs(condition),
      },
      timeoutMs,
    );
    if (outcome === "closed") {
      throw new Error("agent socket closed before condition met");
    }
    if (outcome === "timeout") {
      throw new UntilTimeoutError(
        `condition not met within ${timeoutMs! / 1000}s`,
      );
    }
    if (formatter !== undefined) {
      const text = formatter.end();
      if (text !== "") {
        context.process.stdout.write(text);
      }
    }
    if (stopReason === "stoppedOnAsk") {
      throw !gateOpen && promptId !== undefined
        ? new QueuedBehindAskError(state)
        : new StoppedOnAskError(state);
    }
  } finally {
    client.close();
  }
}

/**
 * The turn text a `prompt` argument names: the argument itself, or all of
 * stdin for `-` (pictl's `<message|->` form, which the heredoc briefs agents
 * write rely on). The shell's trailing newline is not part of the text.
 */
export async function turnTextFrom(
  argument: string,
  stdin: AsyncIterable<Buffer | string>,
): Promise<string> {
  if (argument !== "-") {
    return argument;
  }
  const text = (await readStdin(stdin)).replace(/\n$/, "");
  if (text === "") {
    // An empty turn would exit 0 and hide a heredoc or pipe that produced
    // nothing.
    throw new UsageError("prompt -: stdin is empty, so there is no turn text");
  }
  return text;
}

async function promptCommand(
  this: CommandContext,
  flags: PromptFlags,
  argument: string,
): Promise<void> {
  const type = flags.type ?? "messages";
  const condition: UntilCondition = flags.until ?? {
    kind: "state",
    name: "input-needed",
  };
  const timeoutMs =
    flags.timeout === undefined ? undefined : secondsToTimerMs(flags.timeout);
  const detach = flags.detach || flags.noQuery;
  if (
    detach &&
    (flags.type !== undefined ||
      flags.json ||
      flags.show.length > 0 ||
      flags.until !== undefined ||
      flags.timeout !== undefined)
  ) {
    throw new UsageError(
      "--detach (or --no-query, which implies it) cannot combine with " +
        "--type/--json/--show/--until/--timeout",
    );
  }
  const formatOptions: MessageFormatOptions = {
    ...DEFAULT_MESSAGE_FORMAT_OPTIONS,
    presentationPolicy: policyFromFlags(DEFAULT_SOURCE, flags),
  };
  // Reading stdin is Node-specific; Stricli's process type models portable
  // stdio only.
  const text = await turnTextFrom(
    argument,
    (this.process as NodeJS.Process).stdin,
  );
  const agent = await ensureAgentRunning(oneTarget(this).id);
  if (detach) {
    await submitPrompt(agent, flags, text);
    return;
  }
  if (type === "events") {
    await promptEvents(
      this,
      agent,
      flags.json,
      formatOptions,
      () => submitPrompt(agent, flags, text),
      condition,
      timeoutMs,
    );
    return;
  }
  await promptLive(
    this,
    agent,
    type,
    flags.json,
    formatOptions,
    () => submitPrompt(agent, flags, text),
    condition,
    timeoutMs,
  );
}

export const promptRoute = {
  prompt: commandOneTarget<PromptFlags, [string]>({
    common: true,
    docs: { brief: "send a turn to the agent and stream it" },
    parameters: {
      flags: promptFlags,
      aliases: { d: "detach" },
      positional: {
        kind: "tuple",
        parameters: [
          stringArg("Turn text, or - to read it from stdin", "text|-"),
        ],
      },
    },
    audited: true,
    func: promptCommand,
  }),
} as const;
