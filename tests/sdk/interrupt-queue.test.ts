// SDK expectation: what the CLI's queue does across an interrupt, the
// fact the daemon's queue model and user-message-tracking.md rely on.
// (a) A plain `Query.interrupt()` aborts the running turn only: a prompt
// queued behind it survives (the receipt lists it as `still_queued`) and
// runs as its own turn right after the aborted turn's `result`. (b) A `now`
// prompt is an interrupt (docs/claude-agent-sdk.md, "Queued prompts
// coalesce by run"); a default-priority prompt queued before it in the
// tool-call window survives it the same way. (c) A `/command` sent with
// `now` also interrupts and runs expanded. In each case the aborted turn's
// user entry stays in the file with no assistant reply. Diagnostics:
// lifecycle states per uuid and the receipts land in the scratch dir.
// LIVE: one haiku session, ~7 calls.

import {
  newEntryId,
  asEntryId,
  asSessionId,
  type EntryId,
  type SessionId,
} from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  SDKControlInterruptResponse,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  queuedCommandSourceEntryId,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";
import type {
  CommandLifecycleFrame,
  SdkFrame,
} from "../../src/core/protocol/index.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SLEEP_TURN =
  "Run `sleep 4` as a Bash tool call, then reply with the single word DONE.";
/** A CLI that never closes a lifecycle would hang the probe; a quiet
 *  stream this long ends the session so the assertions report instead. */
const INACTIVITY_MS = 60_000;

function userMessage(
  content: string,
  entryId: EntryId,
  placement: Pick<SDKUserMessage, "priority"> = {},
): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content },
    parent_tool_use_id: null,
    ...placement,
  };
}

function hasToolUse(frame: SdkFrame): boolean {
  return (
    frame.type === "assistant" &&
    frame.message.content.some((block) => block.type === "tool_use")
  );
}

interface PromptIds {
  /** (a): a sleep turn, a `later` prompt pushed at its tool call, then
   *  `interrupt()`; a default prompt pushed at the aborted result. */
  sleepA: EntryId;
  later: EntryId;
  afterA: EntryId;
  /** (b): a sleep turn; at its tool call a default prompt, then a `now`
   *  prompt. */
  sleepB: EntryId;
  before: EntryId;
  now: EntryId;
  /** (c): a sleep turn; at its tool call `/cost` with `now`. */
  sleepC: EntryId;
  commandNow: EntryId;
}

interface Capture {
  entries: SessionEntry[];
  promptIds: PromptIds;
  /** Lifecycle states per uuid, in stream order. */
  lifecycles: Map<EntryId, CommandLifecycleFrame["state"][]>;
  receipts: (SDKControlInterruptResponse | undefined)[];
  /** `result` subtypes in stream order. */
  results: string[];
}

async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("interrupt-queue");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const promptIds: PromptIds = {
    sleepA: newEntryId(),
    later: newEntryId(),
    afterA: newEntryId(),
    sleepB: newEntryId(),
    before: newEntryId(),
    now: newEntryId(),
    sleepC: newEntryId(),
    commandNow: newEntryId(),
  };
  const lifecycles = new Map<EntryId, CommandLifecycleFrame["state"][]>();
  const receipts: (SDKControlInterruptResponse | undefined)[] = [];
  const results: string[] = [];
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      allowedTools: ["Bash(sleep:*)"],
      permissionMode: "dontAsk",
      includePartialMessages: true,
    },
  });
  /** True once every uuid has a terminal lifecycle state. */
  const allClosed = (entryIds: EntryId[]): boolean =>
    entryIds.every((entryId) => {
      const last = lifecycles.get(entryId)?.at(-1);
      return last === "completed" || last === "cancelled";
    });
  const steps: {
    trigger: (frame: SdkFrame) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: hasToolUse,
      run: () =>
        channel.push(
          userMessage("Reply LAMBDA.", promptIds.later, { priority: "later" }),
        ),
    },
    {
      // Interrupting in the push's own tick races the CLI's enqueue.
      trigger: () =>
        lifecycles.get(promptIds.later)?.includes("queued") ?? false,
      run: () => {
        void liveQuery.interrupt().then((receipt) => receipts.push(receipt));
      },
    },
    {
      trigger: (frame) => frame.type === "result",
      run: () => channel.push(userMessage("Reply MU.", promptIds.afterA)),
    },
    {
      trigger: () => allClosed([promptIds.later, promptIds.afterA]),
      run: () => channel.push(userMessage(SLEEP_TURN, promptIds.sleepB)),
    },
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(userMessage("Reply NU.", promptIds.before));
        channel.push(
          userMessage("Reply OMICRON.", promptIds.now, { priority: "now" }),
        );
      },
    },
    {
      trigger: () => allClosed([promptIds.before, promptIds.now]),
      run: () => channel.push(userMessage(SLEEP_TURN, promptIds.sleepC)),
    },
    {
      trigger: hasToolUse,
      run: () =>
        channel.push(
          userMessage("/cost", promptIds.commandNow, { priority: "now" }),
        ),
    },
    {
      trigger: () => allClosed([promptIds.commandNow]),
      run: () => channel.end(),
    },
  ];
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  let inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
  channel.push(userMessage(SLEEP_TURN, promptIds.sleepA));
  try {
    for await (const frame of liveQuery) {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "result") {
        results.push(frame.subtype);
      }
      if (frame.type === "command_lifecycle") {
        const promptId = asEntryId(frame.command_uuid);
        const states = lifecycles.get(promptId) ?? [];
        states.push(frame.state);
        lifecycles.set(promptId, states);
      }
      if (steps[0]?.trigger(frame)) steps.shift()?.run();
    }
  } finally {
    clearTimeout(inactivity);
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  const filePath = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(filePath);
  rmSync(cwd, { recursive: true, force: true });
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  writeFileSync(
    join(configDir, "receipts.json"),
    JSON.stringify({ promptIds, receipts, results }, null, 2),
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { entries, promptIds, lifecycles, receipts, results };
}

const capture = runSession();

function userEntryText(
  entries: SessionEntry[],
  entryId: EntryId,
): string | undefined {
  const entry = entries.find(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
  const content = (entry?.message as { content?: unknown } | undefined)
    ?.content;
  return typeof content === "string" ? content : undefined;
}

function userEntryIndex(entries: SessionEntry[], entryId: EntryId): number {
  return entries.findIndex(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
}

test("a plain interrupt leaves queued prompts to run after the aborted result", async () => {
  const { entries, promptIds, lifecycles, receipts } = await capture;
  console.log(
    `receipts: ${JSON.stringify(receipts)}; lifecycles: ${JSON.stringify([...lifecycles])}`,
  );
  assert.deepEqual(receipts[0]?.still_queued, [promptIds.later]);
  assert.deepEqual(lifecycles.get(promptIds.later)?.at(-1), "completed");
  assert.equal(userEntryText(entries, promptIds.later), "Reply LAMBDA.");
  assert.ok(
    userEntryIndex(entries, promptIds.sleepA) <
      userEntryIndex(entries, promptIds.later) &&
      userEntryIndex(entries, promptIds.later) <
        userEntryIndex(entries, promptIds.afterA),
    "file order: sleep, surviving later prompt, prompt pushed at the result",
  );
});

test("a `now` prompt interrupts; a default prompt queued before it survives and runs after", async () => {
  const { entries, promptIds, lifecycles } = await capture;
  assert.deepEqual(lifecycles.get(promptIds.before)?.at(-1), "completed");
  assert.equal(userEntryText(entries, promptIds.now), "Reply OMICRON.");
  assert.equal(userEntryText(entries, promptIds.before), "Reply NU.");
  assert.equal(
    entries.some(
      (entry) => queuedCommandSourceEntryId(entry) === promptIds.before,
    ),
    false,
    "the surviving prompt was steered",
  );
  assert.ok(
    userEntryIndex(entries, promptIds.sleepB) <
      userEntryIndex(entries, promptIds.now) &&
      userEntryIndex(entries, promptIds.now) <
        userEntryIndex(entries, promptIds.before),
    "file order: sleep, now, surviving default",
  );
});

test("a /command with `now` interrupts and runs expanded", async () => {
  const { entries, promptIds, results } = await capture;
  console.log(`results: ${results.join(" ")}`);
  assert.match(
    userEntryText(entries, promptIds.commandNow) ?? "",
    /<command-name>\/usage<\/command-name>/u,
  );
});
