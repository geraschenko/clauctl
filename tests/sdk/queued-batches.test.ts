// SDK expectation: how the CLI records several stamped prompts queued at
// once — the coalescing rule queue-model.ts is built on. Steers (default
// priority absorbed at a tool result) are never merged: one queued_command
// attachment per member. Appends (shouldQuery: false) are never merged: one
// user entry each, whether idle or queued. Within a same-priority bucket,
// a maximal run of consecutive querying members merges into one `\n`-joined
// user entry whose uuid is the run's LAST member; an append splits runs.
// A run with a block-form member merges to one block array instead
// (strings lifted to text blocks; the `\n` separator ends the earlier
// member's last text block). The CLI dequeues one run per result and
// re-ranks the queue at each: a higher-priority prompt accepted mid-drain
// runs before the bucket's remaining runs. Evidence:
// docs/derisk/queued-batches/. LIVE: one haiku session, ~11 calls.

import {
  newEntryId,
  asSessionId,
  type EntryId,
  type SessionId,
} from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  type SDKMessage,
  type SDKUserMessage,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import type { ImageBlockParam } from "@anthropic-ai/sdk/resources";
import {
  queuedCommandSourceEntryId,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";
import {
  inputChannel,
  type CommandLifecycleMessage,
  isCommandLifecycle,
} from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SLEEP_TURN =
  "Run `sleep 4` as a Bash tool call, then reply with the single word DONE.";
const TEXT_TURN =
  "Write the numbers 1 through 60 in words, separated by commas, nothing else.";

type Placement = Pick<SDKUserMessage, "priority" | "shouldQuery">;

function userMessage(
  content: SDKUserMessage["message"]["content"],
  entryId: EntryId,
  placement: Placement = {},
): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content },
    parent_tool_use_id: null,
    ...placement,
  };
}

/** 1x1 red PNG, the shape `clauctl prompt --image` sends. */
const IMAGE: ImageBlockParam = {
  type: "image",
  source: {
    type: "base64",
    media_type: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  },
};

const LATER: Placement = { priority: "later" };
const APPEND: Placement = { shouldQuery: false };

function hasToolUse(message: SDKMessage): boolean {
  return (
    message.type === "assistant" &&
    message.message.content.some((block) => block.type === "tool_use")
  );
}

function isLifecycleCompleted(
  message: SDKMessage | CommandLifecycleMessage,
  entryId: EntryId,
): boolean {
  return (
    isCommandLifecycle(message) &&
    message.command_uuid === entryId &&
    message.state === "completed"
  );
}

interface Stamped {
  sleepTurn: EntryId;
  steer: [EntryId, EntryId, EntryId];
  textTurn: EntryId;
  /** Default priority, queued during a text-only turn. */
  defaultRun: [EntryId, EntryId, EntryId];
  /** Idle appends back to back, then a turn. */
  idleAppend: [EntryId, EntryId, EntryId];
  secondSleepTurn: EntryId;
  /** `later`: querying (image + text), querying, append, querying. */
  mixed: [EntryId, EntryId, EntryId, EntryId];
  /** Default priority, pushed during the turn of `mixed`'s first run. */
  midDrain: EntryId;
}

interface Capture {
  entries: SessionEntry[];
  stamped: Stamped;
  /** The query stream in order. */
  events: SDKMessage[];
}

/** One session, four batches. Each batch is pushed at the moment that
 *  decides its placement (tool call on the stream, first stream_event,
 *  idle) and the next step starts when the batch's last member completes. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("queued-batches");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const stamped: Stamped = {
    sleepTurn: newEntryId(),
    steer: [newEntryId(), newEntryId(), newEntryId()],
    textTurn: newEntryId(),
    defaultRun: [newEntryId(), newEntryId(), newEntryId()],
    idleAppend: [newEntryId(), newEntryId(), newEntryId()],
    secondSleepTurn: newEntryId(),
    mixed: [newEntryId(), newEntryId(), newEntryId(), newEntryId()],
    midDrain: newEntryId(),
  };
  const awaitingCompletion = new Set<EntryId>([
    stamped.midDrain,
    stamped.mixed[3],
  ]);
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
  // Each step is (trigger, action); the action runs on the first message
  // matching the trigger, then the next step arms.
  const steps: {
    trigger: (message: SDKMessage) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(userMessage("Also say ONE.", stamped.steer[0]));
        channel.push(userMessage("Also say TWO.", stamped.steer[1]));
        channel.push(userMessage("Also say THREE.", stamped.steer[2]));
      },
    },
    {
      // The steers complete inside the running turn; wait for its result so
      // the text turn is the one the next batch is queued into.
      trigger: (message) => message.type === "result",
      run: () => channel.push(userMessage(TEXT_TURN, stamped.textTurn)),
    },
    {
      trigger: (message) => message.type === "stream_event",
      run: () => {
        channel.push(userMessage("Reply ALPHA.", stamped.defaultRun[0]));
        channel.push(userMessage("Reply BETA.", stamped.defaultRun[1]));
        channel.push(userMessage("Reply GAMMA.", stamped.defaultRun[2]));
      },
    },
    {
      trigger: (message) =>
        isLifecycleCompleted(message, stamped.defaultRun[2]),
      run: () => {
        channel.push(
          userMessage("Note the word DELTA.", stamped.idleAppend[0], APPEND),
        );
        channel.push(
          userMessage("Note the word EPSILON.", stamped.idleAppend[1], APPEND),
        );
        channel.push(
          userMessage("Reply with the noted words.", stamped.idleAppend[2]),
        );
      },
    },
    {
      trigger: (message) =>
        isLifecycleCompleted(message, stamped.idleAppend[2]),
      run: () => channel.push(userMessage(SLEEP_TURN, stamped.secondSleepTurn)),
    },
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(
          userMessage(
            [IMAGE, { type: "text", text: "Reply RHO." }],
            stamped.mixed[0],
            LATER,
          ),
        );
        channel.push(userMessage("Reply SIGMA.", stamped.mixed[1], LATER));
        channel.push(
          userMessage("Note the word TAU.", stamped.mixed[2], {
            ...LATER,
            ...APPEND,
          }),
        );
        channel.push(userMessage("Reply UPSILON.", stamped.mixed[3], LATER));
      },
    },
    {
      // The sleep turn's result dequeues `mixed`'s first run; the first
      // stream_event after it is that run's turn, the mid-drain window.
      trigger: (message) => message.type === "result",
      run: () => {},
    },
    {
      trigger: (message) => message.type === "stream_event",
      run: () => channel.push(userMessage("Reply OMEGA.", stamped.midDrain)),
    },
    {
      // Whichever of the two completes last ends the session, so a CLI that
      // stops re-ranking still produces a file to assert on.
      trigger: (message) => {
        for (const entryId of awaitingCompletion) {
          if (isLifecycleCompleted(message, entryId))
            awaitingCompletion.delete(entryId);
        }
        return awaitingCompletion.size === 0;
      },
      run: () => channel.end(),
    },
  ];
  const events: SDKMessage[] = [];
  let sessionId: SessionId | undefined;
  channel.push(userMessage(SLEEP_TURN, stamped.sleepTurn));
  try {
    for await (const message of liveQuery) {
      events.push(message);
      if (message.type === "system" && message.subtype === "init") {
        sessionId = asSessionId(message.session_id);
      }
      if (steps[0]?.trigger(message)) steps.shift()?.run();
    }
  } finally {
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  const filePath = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(filePath);
  rmSync(cwd, { recursive: true, force: true });
  // Diagnostics for a failing run: what the query stream said, next to the file.
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    events.map((message) => JSON.stringify(message)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { entries, stamped, events };
}

const capture = runSession();

/** Each result frame's consumed prompt uuids, in stream order. */
function resultEntryIdLists(events: SDKMessage[]): (string[] | undefined)[] {
  return events.flatMap((message) =>
    message.type === "result" ? [message.user_message_uuids] : [],
  );
}

function userEntryContent(entries: SessionEntry[], entryId: EntryId): unknown {
  const entry = entries.find(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
  return (entry?.message as { content?: unknown } | undefined)?.content;
}

function userEntryText(
  entries: SessionEntry[],
  entryId: EntryId,
): string | undefined {
  const content = userEntryContent(entries, entryId);
  return typeof content === "string" ? content : undefined;
}

function userEntryIndex(entries: SessionEntry[], entryId: EntryId): number {
  return entries.findIndex(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
}

function queuedCommandSources(entries: SessionEntry[]): EntryId[] {
  return entries.flatMap((entry) => {
    const sourceEntryId = queuedCommandSourceEntryId(entry);
    return sourceEntryId === undefined ? [] : [sourceEntryId];
  });
}

test("steers are never merged: one queued_command attachment per member, no user entry", async () => {
  const { entries, stamped } = await capture;
  assert.deepEqual(queuedCommandSources(entries), stamped.steer);
  for (const entryId of stamped.steer) {
    assert.equal(userEntryText(entries, entryId), undefined);
  }
});

test("a run of querying default-priority prompts merges into one entry under the last uuid", async () => {
  const { entries, stamped } = await capture;
  const [first, second, last] = stamped.defaultRun;
  assert.equal(userEntryText(entries, first), undefined);
  assert.equal(userEntryText(entries, second), undefined);
  assert.equal(
    userEntryText(entries, last),
    "Reply ALPHA.\nReply BETA.\nReply GAMMA.",
  );
});

test("appends are never merged: idle appends and the following turn are separate entries", async () => {
  const { entries, stamped } = await capture;
  const [firstAppend, secondAppend, turn] = stamped.idleAppend;
  assert.equal(userEntryText(entries, firstAppend), "Note the word DELTA.");
  assert.equal(userEntryText(entries, secondAppend), "Note the word EPSILON.");
  assert.equal(userEntryText(entries, turn), "Reply with the noted words.");
});

test("an append splits a bucket into runs, and a block-form member makes the run a block array: [Q, Q, A, Q] → [blocks] (last uuid), A, Q", async () => {
  const { entries, stamped } = await capture;
  const [firstQuery, secondQuery, append, lastQuery] = stamped.mixed;
  assert.equal(userEntryContent(entries, firstQuery), undefined);
  assert.deepEqual(userEntryContent(entries, secondQuery), [
    IMAGE,
    { type: "text", text: "Reply RHO.\n" },
    { type: "text", text: "Reply SIGMA." },
  ]);
  assert.equal(userEntryText(entries, append), "Note the word TAU.");
  assert.equal(userEntryText(entries, lastQuery), "Reply UPSILON.");
});

test("each result's user_message_uuids lists the turn's prompt, then its merged run members or folded-in steers", async () => {
  const { events, stamped } = await capture;
  const [firstQuery, secondQuery, append, lastQuery] = stamped.mixed;
  assert.deepEqual(resultEntryIdLists(events), [
    [stamped.sleepTurn, ...stamped.steer],
    [stamped.textTurn],
    stamped.defaultRun,
    ...stamped.idleAppend.map((entryId) => [entryId]),
    [stamped.secondSleepTurn],
    [firstQuery, secondQuery],
    [stamped.midDrain],
    [append],
    [lastQuery],
  ]);
  const mergedRunResult = events.find(
    (message) =>
      message.type === "result" &&
      message.user_message_uuids?.includes(stamped.defaultRun[0]),
  );
  assert.equal(
    mergedRunResult?.type === "result" && mergedRunResult.user_message_uuid,
    stamped.defaultRun[2],
  );
});

test("a higher-priority prompt accepted mid-drain runs before the bucket's remaining runs", async () => {
  const { entries, stamped } = await capture;
  const [, firstRun, append, lastQuery] = stamped.mixed;
  assert.equal(userEntryText(entries, stamped.midDrain), "Reply OMEGA.");
  const firstRunAt = userEntryIndex(entries, firstRun);
  const midDrainAt = userEntryIndex(entries, stamped.midDrain);
  const appendAt = userEntryIndex(entries, append);
  const lastQueryAt = userEntryIndex(entries, lastQuery);
  assert.ok(
    firstRunAt < midDrainAt && midDrainAt < appendAt && appendAt < lastQueryAt,
    `file order: run 1 @${firstRunAt}, mid-drain @${midDrainAt}, append @${appendAt}, last @${lastQueryAt}`,
  );
});
