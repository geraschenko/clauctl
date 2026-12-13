// SDK expectation: the classification table in docs/specs/session-tracker.md
// — which uuids the query stream and the session file share — plus the two
// facts the stream merge leans on: shared uuids arrive in the same relative
// order on both sides, and the CLI persists a host-stamped
// `SDKUserMessage.uuid` as the file's `user` entry uuid (except for a message
// steered into a running turn, which only surfaces as
// `attachment.source_uuid`). Evidence: docs/derisk/stream-classification/,
// docs/derisk/uuid-stamping/. LIVE: one haiku session, ~8 calls.

import {
  UUID_PATTERN,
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
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const HOOK = { hooks: [{ type: "command", command: "echo hook-ran" }] };
const SETTINGS = {
  hooks: { PostToolUse: [{ matcher: "Bash", ...HOOK }], Stop: [HOOK] },
};

function userMessage(text: string, entryId: EntryId): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

function typeAndSubtype(item: SdkFrame | SessionEntry): string {
  return `${item.type}/${"subtype" in item ? item.subtype : "-"}`;
}

function hasToolUse(frame: SdkFrame): boolean {
  return (
    frame.type === "assistant" &&
    frame.message.content.some((block) => block.type === "tool_use")
  );
}

interface Capture {
  frames: SdkFrame[];
  entries: SessionEntry[];
  promptIds: { idle: EntryId; steered: EntryId; final: EntryId };
}

/** One session: a stamped Bash turn with a second stamped message steered
 *  into it, `/cost` (local command), `/compact`, a stamped closing turn. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("stream-classification", SETTINGS);
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const promptIds = {
    idle: newEntryId(),
    steered: newEntryId(),
    final: newEntryId(),
  };
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      allowedTools: ["Bash"],
      permissionMode: "auto",
      includePartialMessages: true,
    },
  });
  // Each step runs when the previous turn's `result` arrives; the steered
  // message goes in as soon as the first turn's tool call is on the stream.
  const steps: (() => void)[] = [
    () => channel.push(userMessage("/cost", newEntryId())),
    () => channel.push(userMessage("/compact", newEntryId())),
    () =>
      channel.push(
        userMessage("Reply with exactly the word pong.", promptIds.final),
      ),
    () => channel.end(),
  ];
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  let steeredSent = false;
  channel.push(
    userMessage(
      "Run `sleep 3; echo probe-one` as a Bash tool call, then reply with the single word DONE.",
      promptIds.idle,
    ),
  );
  try {
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        assert.match(frame.session_id, UUID_PATTERN);
        sessionId = asSessionId(frame.session_id);
      }
      if (!steeredSent && hasToolUse(frame)) {
        steeredSent = true;
        channel.push(
          userMessage("Also say the word QUEUED.", promptIds.steered),
        );
      }
      if (frame.type === "result") steps.shift()?.();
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
  return { frames, entries, promptIds };
}

const capture = runSession();

test("shared classes: query assistant/user/compact_boundary uuids are in the file", async () => {
  const { frames, entries } = await capture;
  const fileEntryIds = new Set(entries.map((entry) => entry.uuid));
  const shared = frames.filter(
    (frame) =>
      frame.type === "assistant" ||
      frame.type === "user" ||
      (frame.type === "system" && frame.subtype === "compact_boundary"),
  );
  assert.ok(shared.some((message) => message.type === "assistant"));
  assert.ok(shared.some((message) => message.type === "user"));
  assert.ok(shared.some((message) => message.type === "system"));
  for (const message of shared) {
    assert.ok(message.uuid, `${typeAndSubtype(message)} without uuid`);
    assert.ok(
      fileEntryIds.has(asEntryId(message.uuid)),
      `${typeAndSubtype(message)} ${message.uuid} not in file`,
    );
  }
});

test("query-only classes never share a uuid with the file", async () => {
  const { frames, entries } = await capture;
  const fileEntryIds = new Set(entries.map((entry) => entry.uuid));
  const queryOnly = frames.filter(
    (frame) =>
      frame.type === "result" ||
      frame.type === "stream_event" ||
      (frame.type === "system" && frame.subtype !== "compact_boundary"),
  );
  assert.ok(queryOnly.some((frame) => frame.type === "result"));
  assert.ok(queryOnly.some((frame) => frame.type === "stream_event"));
  for (const frame of queryOnly) {
    assert.ok(
      frame.uuid === undefined || !fileEntryIds.has(asEntryId(frame.uuid)),
      `${typeAndSubtype(frame)} ${frame.uuid} unexpectedly in file`,
    );
  }
});

test("local command output: query assistant shares its uuid with the file's system/local_command", async () => {
  const { frames, entries } = await capture;
  const localCommands = entries.filter(
    (entry) => entry.type === "system" && entry.subtype === "local_command",
  );
  assert.equal(localCommands.length, 1, "/cost should log one local_command");
  const twin = frames.find((frame) => frame.uuid === localCommands[0].uuid);
  assert.equal(twin?.type, "assistant");
});

test("hooks run but never reach the query stream", async () => {
  const { frames, entries } = await capture;
  assert.ok(
    entries.some((entry) => entry.subtype === "stop_hook_summary"),
    "Stop hook did not run",
  );
  for (const frame of frames) {
    assert.ok(
      !/hook/.test(typeAndSubtype(frame)),
      `${typeAndSubtype(frame)} on query stream`,
    );
  }
});

test("stamped SDKUserMessage.uuid becomes the file's user entry uuid; a steered message only surfaces as attachment.source_uuid", async () => {
  const { frames, entries, promptIds } = await capture;
  const userEntry = (entryId: EntryId): SessionEntry | undefined =>
    entries.find((entry) => entry.uuid === entryId && entry.type === "user");
  assert.ok(userEntry(promptIds.idle));
  assert.ok(userEntry(promptIds.final));
  assert.equal(userEntry(promptIds.steered), undefined);
  assert.ok(
    entries.some((entry) => {
      const attachment = entry.attachment as
        { type?: string; source_uuid?: string } | undefined;
      return (
        attachment?.type === "queued_command" &&
        attachment.source_uuid === promptIds.steered
      );
    }),
    "steered message not recorded as queued_command attachment",
  );
  for (const entryId of Object.values(promptIds)) {
    assert.ok(
      !frames.some((frame) => frame.uuid === entryId),
      "query stream echoed a stamped uuid",
    );
  }
});

// The transcript keeps one stream per response and takes each block out of
// it as the block's `assistant` message arrives (src/tui/transcript.ts,
// StreamingComponent.finalizedNodeIds), which relies on this ordering.
test("the CLI emits one assistant message per content block, between the block's start and stop, before message_stop", async () => {
  const { frames } = await capture;
  let open:
    | { apiMessageId: string; blocksStarted: number; framesSeen: number }
    | undefined;
  let responsesSeen = 0;
  for (const frame of frames) {
    if ("parent_tool_use_id" in frame && frame.parent_tool_use_id !== null) {
      continue;
    }
    if (frame.type === "stream_event") {
      const event = frame.event;
      if (event.type === "message_start") {
        assert.equal(open, undefined, "message_start inside a response");
        open = {
          apiMessageId: event.message.id,
          blocksStarted: 0,
          framesSeen: 0,
        };
      } else if (event.type === "content_block_start") {
        assert.ok(open);
        assert.equal(event.index, open.blocksStarted);
        open.blocksStarted += 1;
      } else if (event.type === "content_block_stop") {
        assert.ok(open);
        assert.equal(
          open.framesSeen,
          event.index + 1,
          `block ${event.index} stopped before its assistant message`,
        );
      } else if (event.type === "message_stop") {
        assert.ok(open);
        assert.equal(open.framesSeen, open.blocksStarted);
        responsesSeen += 1;
        open = undefined;
      }
    } else if (frame.type === "assistant" && open !== undefined) {
      // Assistant messages outside a stream (local-command synthesis) have
      // no partials to relate to.
      assert.equal(frame.message.id, open.apiMessageId);
      assert.equal(frame.message.content.length, 1);
      assert.equal(
        open.framesSeen,
        open.blocksStarted - 1,
        `assistant message for block ${open.framesSeen} arrived outside its block`,
      );
      open.framesSeen += 1;
    }
  }
  assert.ok(responsesSeen >= 2);
});

// The query stream can repeat a shared uuid (observed: the /cost output
// re-emitted after /compact when it was the compaction's preserved tail), so
// the daemon dedups query uuids first-wins before merging; the invariant it
// relies on is the order of first occurrences.
test("shared uuids appear in the same relative order on both streams", async () => {
  const { frames, entries } = await capture;
  const queryUuids = new Set(frames.map((frame) => frame.uuid));
  const fileEntryIds = new Set(entries.map((entry) => entry.uuid));
  const sharedOnQuery = [
    ...new Set(
      frames
        .map((frame) => frame.uuid)
        .filter(
          (uuid) => uuid !== undefined && fileEntryIds.has(asEntryId(uuid)),
        ),
    ),
  ];
  const sharedOnFile = entries
    .map((entry) => entry.uuid)
    .filter((entryId) => entryId !== undefined && queryUuids.has(entryId));
  assert.ok(sharedOnQuery.length >= 10);
  assert.deepEqual(sharedOnQuery, sharedOnFile);
});
