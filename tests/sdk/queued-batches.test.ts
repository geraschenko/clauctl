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
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ImageBlockParam } from "@anthropic-ai/sdk/resources";
import {
  queuedCommandSourceEntryId,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";
import type { SdkFrame } from "../../src/core/protocol/index.ts";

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

function hasToolUse(frame: SdkFrame): boolean {
  return (
    frame.type === "assistant" &&
    frame.message.content.some((block) => block.type === "tool_use")
  );
}

function isLifecycleCompleted(frame: SdkFrame, entryId: EntryId): boolean {
  return (
    frame.type === "command_lifecycle" &&
    frame.command_uuid === entryId &&
    frame.state === "completed"
  );
}

interface PromptIds {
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
  promptIds: PromptIds;
  /** The query stream in order. */
  frames: SdkFrame[];
}

/** One session, four batches. Each batch is pushed at the moment that
 *  decides its placement (tool call on the stream, first stream_event,
 *  idle) and the next step starts when the batch's last member completes. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("queued-batches");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const promptIds: PromptIds = {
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
    promptIds.midDrain,
    promptIds.mixed[3],
  ]);
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      // Bash is the only tool: a tool result absorbs every prompt queued
      // at default priority as a steer, so a call in any other turn (a
      // Read of the image the CLI saves for `mixed`'s first run) would
      // fold the mid-drain prompt into that turn.
      tools: ["Bash"],
      allowedTools: ["Bash(sleep:*)"],
      permissionMode: "dontAsk",
      includePartialMessages: true,
    },
  });
  // Each step is (trigger, action); the action runs on the first message
  // matching the trigger, then the next step arms.
  const steps: {
    trigger: (frame: SdkFrame) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(userMessage("Also say ONE.", promptIds.steer[0]));
        channel.push(userMessage("Also say TWO.", promptIds.steer[1]));
        channel.push(userMessage("Also say THREE.", promptIds.steer[2]));
      },
    },
    {
      // The steers complete inside the running turn; wait for its result so
      // the text turn is the one the next batch is queued into.
      trigger: (frame) => frame.type === "result",
      run: () => channel.push(userMessage(TEXT_TURN, promptIds.textTurn)),
    },
    {
      trigger: (frame) => frame.type === "stream_event",
      run: () => {
        channel.push(userMessage("Reply ALPHA.", promptIds.defaultRun[0]));
        channel.push(userMessage("Reply BETA.", promptIds.defaultRun[1]));
        channel.push(userMessage("Reply GAMMA.", promptIds.defaultRun[2]));
      },
    },
    {
      trigger: (frame) => isLifecycleCompleted(frame, promptIds.defaultRun[2]),
      run: () => {
        channel.push(
          userMessage("Note the word DELTA.", promptIds.idleAppend[0], APPEND),
        );
        channel.push(
          userMessage(
            "Note the word EPSILON.",
            promptIds.idleAppend[1],
            APPEND,
          ),
        );
        channel.push(
          userMessage("Reply with the noted words.", promptIds.idleAppend[2]),
        );
      },
    },
    {
      trigger: (frame) => isLifecycleCompleted(frame, promptIds.idleAppend[2]),
      run: () =>
        channel.push(userMessage(SLEEP_TURN, promptIds.secondSleepTurn)),
    },
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(
          userMessage(
            [IMAGE, { type: "text", text: "Reply RHO." }],
            promptIds.mixed[0],
            LATER,
          ),
        );
        channel.push(userMessage("Reply SIGMA.", promptIds.mixed[1], LATER));
        channel.push(
          userMessage("Note the word TAU.", promptIds.mixed[2], {
            ...LATER,
            ...APPEND,
          }),
        );
        channel.push(userMessage("Reply UPSILON.", promptIds.mixed[3], LATER));
      },
    },
    {
      // The sleep turn's result dequeues `mixed`'s first run; the first
      // stream_event after it is that run's turn, the mid-drain window.
      trigger: (frame) => frame.type === "result",
      run: () => {},
    },
    {
      trigger: (frame) => frame.type === "stream_event",
      run: () => channel.push(userMessage("Reply OMEGA.", promptIds.midDrain)),
    },
    {
      // Whichever of the two completes last ends the session, so a CLI that
      // stops re-ranking still produces a file to assert on.
      trigger: (frame) => {
        for (const entryId of awaitingCompletion) {
          if (isLifecycleCompleted(frame, entryId))
            awaitingCompletion.delete(entryId);
        }
        return awaitingCompletion.size === 0;
      },
      run: () => channel.end(),
    },
  ];
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  channel.push(userMessage(SLEEP_TURN, promptIds.sleepTurn));
  try {
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (steps[0]?.trigger(frame)) steps.shift()?.run();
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
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { entries, promptIds, frames };
}

const capture = runSession();

/** Each result frame's consumed prompt uuids, in stream order. */
function resultEntryIdLists(frames: SdkFrame[]): (string[] | undefined)[] {
  return frames.flatMap((frame) =>
    frame.type === "result" ? [frame.user_message_uuids] : [],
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
  const { entries, promptIds } = await capture;
  assert.deepEqual(queuedCommandSources(entries), promptIds.steer);
  for (const entryId of promptIds.steer) {
    assert.equal(userEntryText(entries, entryId), undefined);
  }
});

test("a run of querying default-priority prompts merges into one entry under the last uuid", async () => {
  const { entries, promptIds } = await capture;
  const [firstId, secondId, lastId] = promptIds.defaultRun;
  assert.equal(userEntryText(entries, firstId), undefined);
  assert.equal(userEntryText(entries, secondId), undefined);
  assert.equal(
    userEntryText(entries, lastId),
    "Reply ALPHA.\nReply BETA.\nReply GAMMA.",
  );
});

test("appends are never merged: idle appends and the following turn are separate entries", async () => {
  const { entries, promptIds } = await capture;
  const [firstAppendId, secondAppendId, turnId] = promptIds.idleAppend;
  assert.equal(userEntryText(entries, firstAppendId), "Note the word DELTA.");
  assert.equal(
    userEntryText(entries, secondAppendId),
    "Note the word EPSILON.",
  );
  assert.equal(userEntryText(entries, turnId), "Reply with the noted words.");
});

test("an append splits a bucket into runs, and a block-form member makes the run a block array: [Q, Q, A, Q] → [blocks] (last uuid), A, Q", async () => {
  const { entries, promptIds } = await capture;
  const [firstQueryId, secondQueryId, appendId, lastQueryId] = promptIds.mixed;
  assert.equal(userEntryContent(entries, firstQueryId), undefined);
  assert.deepEqual(userEntryContent(entries, secondQueryId), [
    IMAGE,
    { type: "text", text: "Reply RHO.\n" },
    { type: "text", text: "Reply SIGMA." },
  ]);
  assert.equal(userEntryText(entries, appendId), "Note the word TAU.");
  assert.equal(userEntryText(entries, lastQueryId), "Reply UPSILON.");
});

test("each result's user_message_uuids lists the turn's prompt, then its merged run members or folded-in steers", async () => {
  const { frames, promptIds } = await capture;
  const [firstQueryId, secondQueryId, appendId, lastQueryId] = promptIds.mixed;
  assert.deepEqual(resultEntryIdLists(frames), [
    [promptIds.sleepTurn, ...promptIds.steer],
    [promptIds.textTurn],
    promptIds.defaultRun,
    ...promptIds.idleAppend.map((entryId) => [entryId]),
    [promptIds.secondSleepTurn],
    [firstQueryId, secondQueryId],
    [promptIds.midDrain],
    [appendId],
    [lastQueryId],
  ]);
  const mergedRunResult = frames.find(
    (frame) =>
      frame.type === "result" &&
      frame.user_message_uuids?.includes(promptIds.defaultRun[0]),
  );
  assert.equal(
    mergedRunResult?.type === "result" && mergedRunResult.user_message_uuid,
    promptIds.defaultRun[2],
  );
});

test("a higher-priority prompt accepted mid-drain runs before the bucket's remaining runs", async () => {
  const { entries, promptIds } = await capture;
  const [, firstRunId, appendId, lastQueryId] = promptIds.mixed;
  assert.equal(userEntryText(entries, promptIds.midDrain), "Reply OMEGA.");
  const firstRunAt = userEntryIndex(entries, firstRunId);
  const midDrainAt = userEntryIndex(entries, promptIds.midDrain);
  const appendAt = userEntryIndex(entries, appendId);
  const lastQueryAt = userEntryIndex(entries, lastQueryId);
  assert.ok(
    firstRunAt < midDrainAt && midDrainAt < appendAt && appendAt < lastQueryAt,
    `file order: run 1 @${firstRunAt}, mid-drain @${midDrainAt}, append @${appendAt}, last @${lastQueryAt}`,
  );
});
