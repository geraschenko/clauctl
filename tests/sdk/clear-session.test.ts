// SDK expectation: how a session rollover (`/clear`) looks on the query
// stream and in the files, for the daemon's session bookkeeping and the
// fold's attribution of dequeued prompts (docs/specs/query-pending-list.md).
// Facts pinned: `conversation_reset.new_conversation_id` is NOT the new
// transcript id (only the following `system/init` is authoritative — if
// this starts failing, the init workaround in daemon.ts/agent-state can go);
// every turn opens with a `system/init` right after its lifecycle
// `started` (the reset turn: `conversation_reset`, then the old session's
// frames — a `background_tasks_changed` emptying its task set — then the
// init), before its `result`; the reset command's own entry and a prompt
// queued behind it land in the NEW file; `conversation_reset` names that command's prompt
// (`trigger: "clear"`, `user_message_uuid` = the client's stamp), which is
// how the fold excludes it from the old file. Evidence:
// docs/derisk/clear-vs-session-experiment/ (exp4). LIVE: haiku, ~3 calls.

import {
  newEntryId,
  asSessionId,
  type EntryId,
  type SessionId,
} from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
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

function userMessage(text: string, entryId: EntryId): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

function isLifecycle(
  frame: SdkFrame,
  entryId: EntryId,
  state: CommandLifecycleFrame["state"],
): boolean {
  return (
    frame.type === "command_lifecycle" &&
    frame.command_uuid === entryId &&
    frame.state === state
  );
}

interface PromptIds {
  before: EntryId;
  clear: EntryId;
  /** Pushed right behind `/clear`, so it is queued when the reset runs. */
  behind: EntryId;
  after: EntryId;
}

interface Capture {
  frames: SdkFrame[];
  promptIds: PromptIds;
  /** The init session ids in first-seen order. */
  sessionIds: SessionId[];
  entriesOf: (sessionId: SessionId) => SessionEntry[];
}

async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("clear-session");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const promptIds: PromptIds = {
    before: newEntryId(),
    clear: newEntryId(),
    behind: newEntryId(),
    after: newEntryId(),
  };
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      permissionMode: "dontAsk",
      includePartialMessages: true,
    },
  });
  const steps: {
    trigger: (frame: SdkFrame) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: (frame) => isLifecycle(frame, promptIds.before, "completed"),
      run: () => {
        channel.push(userMessage("/clear", promptIds.clear));
        channel.push(userMessage("Reply BETA.", promptIds.behind));
      },
    },
    {
      trigger: (frame) => isLifecycle(frame, promptIds.behind, "completed"),
      run: () => channel.push(userMessage("Reply GAMMA.", promptIds.after)),
    },
    {
      trigger: (frame) => isLifecycle(frame, promptIds.after, "completed"),
      run: () => channel.end(),
    },
  ];
  const frames: SdkFrame[] = [];
  const sessionIds: SessionId[] = [];
  channel.push(userMessage("Reply ALPHA.", promptIds.before));
  try {
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        const sessionId = asSessionId(frame.session_id);
        if (!sessionIds.includes(sessionId)) sessionIds.push(sessionId);
      }
      if (steps[0]?.trigger(frame)) steps.shift()?.run();
    }
  } finally {
    liveQuery.close();
  }
  const entriesOf = (sessionId: SessionId): SessionEntry[] => {
    const filePath = sessionFilePath(configDir, cwd, sessionId);
    return existsSync(filePath) ? readSessionEntries(filePath) : [];
  };
  const files = Object.fromEntries(
    sessionIds.map((sessionId) => [sessionId, entriesOf(sessionId)]),
  );
  rmSync(cwd, { recursive: true, force: true });
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  return {
    frames,
    promptIds,
    sessionIds,
    entriesOf: (sessionId) => files[sessionId] ?? [],
  };
}

const capture = runSession();

function userEntryIds(entries: SessionEntry[]): EntryId[] {
  return entries.flatMap((entry) =>
    entry.type === "user" && entry.uuid !== undefined ? [entry.uuid] : [],
  );
}

/** Messages after the lifecycle `started` of `uuid`, lifecycle frames
 *  and stream events dropped. */
function turnOpening(capture: Capture, entryId: EntryId): SdkFrame[] {
  const startedAt = capture.frames.findIndex((frame) =>
    isLifecycle(frame, entryId, "started"),
  );
  assert.notEqual(startedAt, -1, `no started frame for ${entryId}`);
  return capture.frames
    .slice(startedAt + 1)
    .filter(
      (frame) =>
        frame.type !== "command_lifecycle" && frame.type !== "stream_event",
    );
}

function isInitOf(frame: SdkFrame, sessionId: SessionId): boolean {
  return (
    frame.type === "system" &&
    frame.subtype === "init" &&
    frame.session_id === sessionId
  );
}

test("/clear rolls the session id over in place: exactly two ids, announced by init", async () => {
  const { sessionIds } = await capture;
  assert.equal(sessionIds.length, 2);
});

test("conversation_reset.new_conversation_id is not the new transcript id", async () => {
  const { frames, sessionIds } = await capture;
  const reset = frames.find((frame) => frame.type === "conversation_reset");
  assert.ok(reset && reset.type === "conversation_reset");
  assert.notEqual(reset.new_conversation_id, sessionIds[1]);
  assert.notEqual(reset.new_conversation_id, sessionIds[0]);
});

test("conversation_reset names the /clear prompt by the client's stamp, not the prompt queued behind it", async () => {
  const { frames, promptIds } = await capture;
  const resets = frames.flatMap((frame) =>
    frame.type === "conversation_reset" ? [frame] : [],
  );
  assert.equal(resets.length, 1);
  assert.equal(resets[0]!.trigger, "clear");
  assert.equal(resets[0]!.user_message_uuid, promptIds.clear);
});

test("every turn opens with its session's init right after `started`; the reset turn's init names the NEW session", async () => {
  const sessionCapture = await capture;
  const oldId = sessionCapture.sessionIds[0]!;
  const newId = sessionCapture.sessionIds[1]!;
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.promptIds.before)[0]!,
      oldId,
    ),
  );
  const [reset, ...afterReset] = turnOpening(
    sessionCapture,
    sessionCapture.promptIds.clear,
  );
  assert.equal(reset?.type, "conversation_reset");
  const initAt = afterReset.findIndex(
    (frame) => frame.type === "system" && frame.subtype === "init",
  );
  assert.ok(isInitOf(afterReset[initAt]!, newId));
  // Nothing speaks for the new session before its init does.
  for (const frame of afterReset.slice(0, initAt)) {
    assert.ok(
      "session_id" in frame && frame.session_id === oldId,
      JSON.stringify(frame),
    );
  }
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.promptIds.behind)[0]!,
      newId,
    ),
  );
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.promptIds.after)[0]!,
      newId,
    ),
  );
});

test("the new init precedes the reset turn's result, which precedes the queued prompt's turn", async () => {
  const sessionCapture = await capture;
  const opening = turnOpening(sessionCapture, sessionCapture.promptIds.clear);
  const resultAt = opening.findIndex((frame) => frame.type === "result");
  const behindStartedAt = sessionCapture.frames.findIndex((frame) =>
    isLifecycle(frame, sessionCapture.promptIds.behind, "started"),
  );
  const resetResultAt = sessionCapture.frames.indexOf(opening[resultAt]!);
  assert.ok(resultAt > 0, "no result for the reset turn");
  assert.ok(resetResultAt < behindStartedAt);
});

test("the reset command's entry and the prompt queued behind it land in the new file", async () => {
  const { promptIds, sessionIds, entriesOf } = await capture;
  const oldId = sessionIds[0]!;
  const newId = sessionIds[1]!;
  const oldEntryIds = userEntryIds(entriesOf(oldId));
  const newEntryIds = userEntryIds(entriesOf(newId));
  assert.ok(oldEntryIds.includes(promptIds.before));
  assert.ok(!oldEntryIds.includes(promptIds.clear));
  assert.ok(!oldEntryIds.includes(promptIds.behind));
  assert.ok(newEntryIds.includes(promptIds.clear));
  assert.ok(newEntryIds.includes(promptIds.behind));
  assert.ok(newEntryIds.includes(promptIds.after));
});
