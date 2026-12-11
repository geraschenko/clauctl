// One hook-events session: hook.ts registered as a command hook (flag
// settings) on all of the SDK's HOOK_EVENTS, the answering shim answering
// every request, and what the session left behind returned as a HookRun.

import { asSessionId } from "../../../src/core/ids.ts";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  watch,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CanUseTool,
  HOOK_EVENTS,
  type HookEvent,
  type HookInput,
  type Options,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../../src/core/protocol/index.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../../src/core/session/file.ts";
import {
  type ApiErrorReply,
  type CapturedRequest,
  type ShimReply,
  startAnsweringShim,
} from "../answering-shim.ts";
import {
  baseEnv,
  makeConfigDir,
  query,
  type SdkFrameQuery,
} from "../harness.ts";

const HOOK_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "hook.ts");
export const ELICIT_SERVER = join(
  dirname(fileURLToPath(import.meta.url)),
  "elicit-server.mjs",
);
/** A model with mid-conversation system messages: hook text reaches it as
 *  system blocks. */
const GATED_MODEL = "claude-fable-5-1";
export const HAIKU = "claude-haiku-4-5-20251001";
/** A subagent's conversation starts with this; scriptedReply leaves it
 *  to the shim's "ok". */
export const SUBTASK_PROMPT = "SUBTASK: say ok";
/** A step whose turn never ends (a blocked prompt may start none) ends the
 *  run's input. */
const STEP_TIMEOUT_MS = 30_000;
const QUERY_TIMEOUT_MS = 240_000;
const HOOK_WAIT_MS = 15_000;

/** An API error the CLI does not retry: HTTP 400. */
const API_ERROR: ApiErrorReply = {
  status: 400,
  errorType: "invalid_request_error",
  message: "probe error",
};

/** hook.ts's output modes: the kinds of hook output. */
export type HookMode =
  "additional-context" | "stdout" | "system-message" | "exit2" | "exit1";

/** What a scenario's callbacks can see of the running session. */
export interface RunContext {
  cwd: string;
  /** The run's Query, once it exists (a permission callback is built
   *  before it). */
  liveQueryStarted: Promise<SdkFrameQuery>;
  /** Resolves once hook.ts has logged `event`. */
  waitForHook(event: HookEvent): Promise<void>;
}

export interface PromptContext extends RunContext {
  query: SdkFrameQuery;
}

export interface ScenarioPrompt {
  text: string;
  /** Runs before the prompt is sent (a settings rewrite, setModel, …). */
  before?: (context: PromptContext) => Promise<void>;
}

export interface HookScenario {
  /** Names the scratch config dir. */
  name: string;
  mode: HookMode;
  /** The only events hook.ts answers in `mode`; absent: every event. */
  answeredEvents?: readonly HookEvent[];
  setup?: (cwd: string) => void;
  prompts: readonly ScenarioPrompt[];
  /** A factory, so the Interrupt trigger can interrupt the query when a
   *  request reaches the shim. */
  reply?: (context: RunContext) => ShimReply;
  /** Extra query options; `env` is merged into the base env. The run's
   *  model is GATED_MODEL, not HAIKU, unless `model` is set here. */
  options?: Options;
  /** Absent: allow everything. `undefined`: no callback. A factory, so
   *  the Notification trigger can hold a permission prompt until its
   *  hook fires. */
  canUseTool?: ((context: RunContext) => CanUseTool) | undefined;
}

/** How a prompt's `before` went: PreModelSwitch's exit 2 makes
 *  `setModel` reject. */
export type BeforeOutcome =
  { kind: "done" } | { kind: "rejected"; error: string };

/** How a prompt's turn ended: its result, or none within the step
 *  timeout, which ends the run's input. */
export type PromptEnd = "result" | "timeout";

export interface PromptOutcome {
  /** Undefined for a prompt without `before`. */
  before: BeforeOutcome | undefined;
  end: PromptEnd;
}

/** The run's scratch paths, which projections normalize. */
export interface RunPaths {
  cwd: string;
  configDir: string;
  hookLog: string;
  /** hook.ts's command line, which `/compact`'s output names. */
  hookCommand: string;
}

export interface SubagentTranscript {
  agentId: string;
  entries: readonly SessionEntry[];
}

export interface HookRun {
  sessionId: string | undefined;
  paths: RunPaths;
  /** Every hook call, in order, as hook.ts logged it. */
  hookCalls: readonly HookCall[];
  /** The main session file. */
  entries: readonly SessionEntry[];
  /** In the order the subagents started. */
  subagentTranscripts: readonly SubagentTranscript[];
  frames: readonly SdkFrame[];
  /** /v1/messages requests (count_tokens excluded). */
  requests: readonly CapturedRequest[];
  /** One per prompt sent, in order; a timeout is the last. */
  promptOutcomes: readonly PromptOutcome[];
  /** What the query's iteration threw, if anything, prefixed with the
   *  query timeout when the run closed the query. */
  queryError: string | undefined;
}

/** A line of hook.ts's log. */
export interface HookCall {
  key: string;
  /** Whether this is the key's first call (the one hook.ts answers). */
  first: boolean;
  input: HookInput;
}

/** One content block of a scripted assistant message. */
interface ScriptedBlock {
  start: object;
  delta: object;
}

/** The server-side auto-mode classifier's verdict on one tool call. */
export type ClassifierOutcome = "flagged" | "not_flagged";

/** The classifier's verdicts by tool use id, as the API reports them in
 *  `message_delta.delta.safeguard_results` (pinned by the permission-denied
 *  trigger; wire format in docs/derisk/hook-events/FINDINGS.md). */
export type ClassifierVerdicts = ReadonlyMap<string, ClassifierOutcome>;

const CLASSIFIER_SAFEGUARD = "dangerous_tool_use";

/** SSE events of an assistant message with `blocks`; `verdicts`, when
 *  the request asked for the classifier. The verdicts travel in the last
 *  two events (`message_delta`, `message_stop`). */
function messageStreamEvents(
  model: string,
  blocks: readonly ScriptedBlock[],
  stopReason: "end_turn" | "tool_use",
  verdicts: ClassifierVerdicts | undefined,
): string[] {
  const events: [string, object][] = [
    [
      "message_start",
      {
        message: {
          id: `msg_probe_${Math.random().toString(36).slice(2)}`,
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
    ],
    ...blocks.flatMap(({ start, delta }, index): [string, object][] => [
      ["content_block_start", { index, content_block: start }],
      ["content_block_delta", { index, delta }],
      ["content_block_stop", { index }],
    ]),
    [
      "message_delta",
      {
        delta: {
          stop_reason: stopReason,
          stop_sequence: null,
          ...(verdicts && { safeguard_results: safeguardResults(verdicts) }),
        },
        usage: { output_tokens: 1 },
      },
    ],
    ["message_stop", {}],
  ];
  return events.map(
    ([type, data]) =>
      `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
  );
}

function safeguardResults(verdicts: ClassifierVerdicts): object[] {
  return [
    {
      type: CLASSIFIER_SAFEGUARD,
      status: {
        type: "available",
        tool_uses: Object.fromEntries(
          [...verdicts].map(([id, outcome]) => [
            id,
            {
              type: "evaluated",
              outcome,
              ...(outcome === "flagged" && {
                explanation: "scripted classifier verdict",
              }),
              cited_rule: null,
            },
          ]),
        ),
      },
    },
  ];
}

function toolUse(id: string, name: string, input: unknown): ScriptedBlock {
  return {
    start: { type: "tool_use", id, name, input: {} },
    delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
  };
}

/** A scripted tool call: `[id, name, input]`. */
export type ScriptedCall = readonly [id: string, name: string, input: unknown];

/** One step of the main agent's script: the reply to the request whose
 *  messages since the last assistant turn contain `after` (a prompt's text,
 *  or a tool use id's result). */
export interface ScriptStep {
  after: string;
  /** Parallel tool calls; empty: the shim's "ok"; "error": API_ERROR;
   *  "held": no response, the request stays open. */
  calls: readonly ScriptedCall[] | "error" | "held";
  /** Runs when the step's request reaches the shim, before the reply. */
  onRequest?: () => void;
  /** The classifier's verdict on every call, when the request asks for
   *  it (auto mode); absent: not_flagged. */
  classifierOutcome?: ClassifierOutcome;
  /** How long the verdict arrives after the calls; absent: at once. */
  classifierDelayMs?: number;
}

interface RequestBody {
  stream?: boolean;
  model?: string;
  messages?: readonly { role: string }[];
  safeguards?: readonly { type: string }[];
}

/** The main agent's script, with the server-side classifier's verdicts
 *  on its calls. Unmatched requests, a subagent's and the CLI's own
 *  non-streaming ones (setModel) get the shim's default. */
export function scriptedReply(steps: readonly ScriptStep[]): ShimReply {
  return (body) => {
    const request = body as RequestBody;
    if (request.stream !== true) return undefined;
    const messages = request.messages ?? [];
    if (JSON.stringify(messages[0]).includes(SUBTASK_PROMPT)) return undefined;
    const lastAssistant = messages.findLastIndex(
      (message) => message.role === "assistant",
    );
    const tail = JSON.stringify(messages.slice(lastAssistant + 1));
    const step = steps.findLast(({ after }) =>
      tail.includes(after.startsWith("toolu_") ? `"${after}"` : after),
    );
    if (step === undefined) return undefined;
    step.onRequest?.();
    if (step.calls === "error") return API_ERROR;
    if (step.calls === "held") return { held: true };
    if (step.calls.length === 0) return undefined;
    const asksClassifier = (request.safeguards ?? []).some(
      ({ type }) => type === CLASSIFIER_SAFEGUARD,
    );
    const outcome = step.classifierOutcome ?? "not_flagged";
    const events = messageStreamEvents(
      request.model ?? "unknown",
      step.calls.map(([id, name, input]) => toolUse(id, name, input)),
      "tool_use",
      asksClassifier
        ? new Map(step.calls.map(([id]) => [id, outcome]))
        : undefined,
    );
    if (step.classifierDelayMs === undefined) return events.join("");
    return {
      head: events.slice(0, -2).join(""),
      pauseMs: step.classifierDelayMs,
      tail: events.slice(-2).join(""),
    };
  };
}

const allowEverything: CanUseTool = async (_name, toolInput) => ({
  behavior: "allow",
  updatedInput: toolInput,
});

/** The log's complete lines: a hook may be mid-append while it is read. */
function readHookCalls(hookLog: string): HookCall[] {
  if (!existsSync(hookLog)) return [];
  return readFileSync(hookLog, "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line) as HookCall);
}

/** Resolves once `hookLog` holds a call of `event`, within HOOK_WAIT_MS;
 *  rejects on a timeout, a watch error or an unreadable log. */
function waitForHookCall(hookLog: string, event: HookEvent): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(error: unknown): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      watcher.close();
      if (error === undefined) resolve();
      else reject(error);
    }
    function check(): void {
      try {
        const logged = readHookCalls(hookLog).some(
          (call) => call.input.hook_event_name === event,
        );
        if (logged) finish(undefined);
      } catch (caught) {
        finish(caught);
      }
    }
    // The log's directory, since the log may not exist yet.
    const watcher = watch(dirname(hookLog), check);
    watcher.on("error", finish);
    const timer = setTimeout(
      () =>
        finish(new Error(`${event} did not fire within ${HOOK_WAIT_MS} ms`)),
      HOOK_WAIT_MS,
    );
    check();
  });
}

function readSubagentTranscripts(sessionFile: string): SubagentTranscript[] {
  const dir = join(sessionFile.replace(/\.jsonl$/, ""), "subagents");
  if (!existsSync(dir)) return [];
  const startedAt = (transcript: SubagentTranscript): string =>
    String(transcript.entries[0]?.["timestamp"] ?? "");
  return readdirSync(dir)
    .flatMap((file) => {
      const agentId = /^agent-(.+)\.jsonl$/.exec(file)?.[1];
      return agentId === undefined
        ? []
        : [{ agentId, entries: readSessionEntries(join(dir, file)) }];
    })
    .sort((a, b) => startedAt(a).localeCompare(startedAt(b)));
}

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

export async function runHookScenario(
  scenario: HookScenario,
): Promise<HookRun> {
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-hook-events-"));
  scenario.setup?.(cwd);
  const configDir = makeConfigDir(
    `hook-events-${scenario.name}`,
    undefined,
    "never-expiring",
  );
  const hookLog = join(configDir, "hook-log.jsonl");
  const hookCommand = [
    "node",
    HOOK_SCRIPT,
    scenario.mode,
    hookLog,
    ...(scenario.answeredEvents === undefined
      ? []
      : [scenario.answeredEvents.join(",")]),
  ]
    .map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`)
    .join(" ");
  const hooks = Object.fromEntries(
    HOOK_EVENTS.map((event) => [
      event,
      [
        {
          matcher: "*",
          hooks: [{ type: "command" as const, command: hookCommand }],
        },
      ],
    ]),
  );
  const paths: RunPaths = { cwd, configDir, hookLog, hookCommand };
  let resolveLiveQuery: (liveQuery: SdkFrameQuery) => void = () => {};
  const liveQueryStarted = new Promise<SdkFrameQuery>((resolve) => {
    resolveLiveQuery = resolve;
  });
  const runContext: RunContext = {
    cwd,
    liveQueryStarted,
    waitForHook: (event) => waitForHookCall(hookLog, event),
  };
  const shim = await startAnsweringShim(scenario.reply?.(runContext));

  // Settles the prompt waiting for its result: with its result, on the
  // step timeout, or with undefined once the query has ended.
  let settleWait: (end: PromptEnd | undefined) => void = () => {};
  let isLiveQueryEnded = false;
  const nextResult = (): Promise<PromptEnd | undefined> =>
    new Promise((resolve) => {
      if (isLiveQueryEnded) return resolve(undefined);
      const timer = setTimeout(() => resolve("timeout"), STEP_TIMEOUT_MS);
      settleWait = (end) => {
        clearTimeout(timer);
        resolve(end);
      };
    });
  const promptOutcomes: PromptOutcome[] = [];
  async function* input(): AsyncGenerator<SDKUserMessage> {
    for (const prompt of scenario.prompts) {
      if (isLiveQueryEnded) return;
      let before: BeforeOutcome | undefined;
      if (prompt.before !== undefined) {
        try {
          const liveQuery = await liveQueryStarted;
          await prompt.before({ ...runContext, query: liveQuery });
          before = { kind: "done" };
        } catch (caught) {
          before = { kind: "rejected", error: String(caught) };
        }
      }
      if (isLiveQueryEnded) return;
      const ended = nextResult();
      yield userMessage(prompt.text);
      const end = await ended;
      if (end === undefined) return;
      promptOutcomes.push({ before, end });
      if (end === "timeout") return;
    }
  }
  const { env: extraEnv = {}, ...extraOptions } = scenario.options ?? {};
  const canUseTool =
    "canUseTool" in scenario
      ? scenario.canUseTool?.(runContext)
      : allowEverything;
  const liveQuery = query({
    prompt: input(),
    options: {
      cwd,
      env: baseEnv(configDir, {
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
        ...(extraEnv as Record<string, string>),
      }),
      model: GATED_MODEL,
      includeHookEvents: true,
      settings: { hooks },
      ...(canUseTool === undefined ? {} : { canUseTool }),
      ...extraOptions,
    },
  });
  resolveLiveQuery(liveQuery);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    liveQuery.close();
  }, QUERY_TIMEOUT_MS);
  const frames: SdkFrame[] = [];
  let sessionId: string | undefined;
  let queryError: string | undefined;
  try {
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId ??= frame.session_id;
      }
      if (frame.type === "result") settleWait("result");
    }
  } catch (caught) {
    queryError = String(caught);
  } finally {
    clearTimeout(timer);
    isLiveQueryEnded = true;
    settleWait(undefined);
    shim.close();
  }
  if (timedOut) {
    queryError = `query closed after ${QUERY_TIMEOUT_MS} ms${queryError === undefined ? "" : `: ${queryError}`}`;
  }
  const sessionFile =
    sessionId === undefined
      ? undefined
      : sessionFilePath(configDir, cwd, asSessionId(sessionId));
  return {
    sessionId,
    paths,
    hookCalls: readHookCalls(hookLog),
    entries:
      sessionFile !== undefined && existsSync(sessionFile)
        ? readSessionEntries(sessionFile)
        : [],
    subagentTranscripts:
      sessionFile === undefined ? [] : readSubagentTranscripts(sessionFile),
    frames,
    requests: shim.requests.filter(
      (request) =>
        request.path.startsWith("/v1/messages") &&
        !request.path.includes("count_tokens"),
    ),
    promptOutcomes: [...promptOutcomes],
    queryError,
  };
}
