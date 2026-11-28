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
import {
  type SDKMessage,
  type SDKUserMessage,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";
import { inputChannel, type CommandLifecycleMessage } from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";

function userMessage(text: string, entryId: EntryId): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

type StreamMessage = SDKMessage | CommandLifecycleMessage;

function isLifecycle(
  message: StreamMessage,
  entryId: EntryId,
  state: CommandLifecycleMessage["state"],
): boolean {
  return (
    message.type === "command_lifecycle" &&
    message.command_uuid === entryId &&
    message.state === state
  );
}

interface Stamped {
  before: EntryId;
  clear: EntryId;
  /** Pushed right behind `/clear`, so it is queued when the reset runs. */
  behind: EntryId;
  after: EntryId;
}

interface Capture {
  events: StreamMessage[];
  stamped: Stamped;
  /** The init session ids in first-seen order. */
  sessionIds: SessionId[];
  entriesOf: (sessionId: SessionId) => SessionEntry[];
}

async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("clear-session");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const stamped: Stamped = {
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
    trigger: (message: StreamMessage) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: (message) => isLifecycle(message, stamped.before, "completed"),
      run: () => {
        channel.push(userMessage("/clear", stamped.clear));
        channel.push(userMessage("Reply BETA.", stamped.behind));
      },
    },
    {
      trigger: (message) => isLifecycle(message, stamped.behind, "completed"),
      run: () => channel.push(userMessage("Reply GAMMA.", stamped.after)),
    },
    {
      trigger: (message) => isLifecycle(message, stamped.after, "completed"),
      run: () => channel.end(),
    },
  ];
  const events: StreamMessage[] = [];
  const sessionIds: SessionId[] = [];
  channel.push(userMessage("Reply ALPHA.", stamped.before));
  try {
    for await (const message of liveQuery) {
      events.push(message);
      if (message.type === "system" && message.subtype === "init") {
        const sessionId = asSessionId(message.session_id);
        if (!sessionIds.includes(sessionId)) sessionIds.push(sessionId);
      }
      if (steps[0]?.trigger(message)) steps.shift()?.run();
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
    events.map((message) => JSON.stringify(message)).join("\n") + "\n",
  );
  return {
    events,
    stamped,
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
function turnOpening(capture: Capture, entryId: EntryId): StreamMessage[] {
  const startedAt = capture.events.findIndex((message) =>
    isLifecycle(message, entryId, "started"),
  );
  assert.notEqual(startedAt, -1, `no started frame for ${entryId}`);
  return capture.events
    .slice(startedAt + 1)
    .filter(
      (message) =>
        message.type !== "command_lifecycle" && message.type !== "stream_event",
    );
}

function isInitOf(message: StreamMessage, sessionId: SessionId): boolean {
  return (
    message.type === "system" &&
    message.subtype === "init" &&
    message.session_id === sessionId
  );
}

test("/clear rolls the session id over in place: exactly two ids, announced by init", async () => {
  const { sessionIds } = await capture;
  assert.equal(sessionIds.length, 2);
});

test("conversation_reset.new_conversation_id is not the new transcript id", async () => {
  const { events, sessionIds } = await capture;
  const reset = events.find((message) => message.type === "conversation_reset");
  assert.ok(reset && reset.type === "conversation_reset");
  assert.notEqual(reset.new_conversation_id, sessionIds[1]);
  assert.notEqual(reset.new_conversation_id, sessionIds[0]);
});

test("conversation_reset names the /clear prompt by the client's stamp, not the prompt queued behind it", async () => {
  const { events, stamped } = await capture;
  const resets = events.flatMap((message) =>
    message.type === "conversation_reset" ? [message] : [],
  );
  assert.equal(resets.length, 1);
  assert.equal(resets[0]!.trigger, "clear");
  assert.equal(resets[0]!.user_message_uuid, stamped.clear);
});

test("every turn opens with its session's init right after `started`; the reset turn's init names the NEW session", async () => {
  const sessionCapture = await capture;
  const oldId = sessionCapture.sessionIds[0]!;
  const newId = sessionCapture.sessionIds[1]!;
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.stamped.before)[0]!,
      oldId,
    ),
  );
  const [reset, ...afterReset] = turnOpening(
    sessionCapture,
    sessionCapture.stamped.clear,
  );
  assert.equal(reset?.type, "conversation_reset");
  const initAt = afterReset.findIndex(
    (message) => message.type === "system" && message.subtype === "init",
  );
  assert.ok(isInitOf(afterReset[initAt]!, newId));
  // Nothing speaks for the new session before its init does.
  for (const message of afterReset.slice(0, initAt)) {
    assert.ok(
      "session_id" in message && message.session_id === oldId,
      JSON.stringify(message),
    );
  }
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.stamped.behind)[0]!,
      newId,
    ),
  );
  assert.ok(
    isInitOf(
      turnOpening(sessionCapture, sessionCapture.stamped.after)[0]!,
      newId,
    ),
  );
});

test("the new init precedes the reset turn's result, which precedes the queued prompt's turn", async () => {
  const sessionCapture = await capture;
  const opening = turnOpening(sessionCapture, sessionCapture.stamped.clear);
  const resultAt = opening.findIndex((message) => message.type === "result");
  const behindStartedAt = sessionCapture.events.findIndex((message) =>
    isLifecycle(message, sessionCapture.stamped.behind, "started"),
  );
  const resetResultAt = sessionCapture.events.indexOf(opening[resultAt]!);
  assert.ok(resultAt > 0, "no result for the reset turn");
  assert.ok(resetResultAt < behindStartedAt);
});

test("the reset command's entry and the prompt queued behind it land in the new file", async () => {
  const { stamped, sessionIds, entriesOf } = await capture;
  const oldId = sessionIds[0]!;
  const newId = sessionIds[1]!;
  const oldEntryIds = userEntryIds(entriesOf(oldId));
  const newEntryIds = userEntryIds(entriesOf(newId));
  assert.ok(oldEntryIds.includes(stamped.before));
  assert.ok(!oldEntryIds.includes(stamped.clear));
  assert.ok(!oldEntryIds.includes(stamped.behind));
  assert.ok(newEntryIds.includes(stamped.clear));
  assert.ok(newEntryIds.includes(stamped.behind));
  assert.ok(newEntryIds.includes(stamped.after));
});
