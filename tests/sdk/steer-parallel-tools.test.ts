// SDK expectation: when a steer is pushed during an API response with
// several parallel tool calls, the CLI absorbs it only after the LAST of
// that response's tool results, and files its queued_command attachment
// after that result and before the next response's first assistant entry
// (docs/claude-agent-sdk.md, "Queued prompts coalesce by run"). The last
// test pins the stream-level boundary the queue model relies on to fire the
// steer dequeue (protocol-server/queue-model.ts, observeSdkFrame): the
// next response's first top-level assistant frame has a new `message.id`
// and follows every tool_result of the parallel response. LIVE: one haiku
// session, ~3 calls.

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
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import {
  queuedCommandSourceEntryId,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { isToolResultEntry } from "../../src/core/session/entry-predicates.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const PARALLEL_TURN =
  "In a single response, issue three Bash tool calls in parallel: `sleep 3`, `sleep 4` and `sleep 5`. Do not run them one after another. When all three have returned, reply with the single word DONE.";
const STEER = "Also mention the word STEERED in your final reply.";
/** A CLI that never closes a lifecycle would hang the probe; a quiet
 *  stream this long ends the session so the assertions report instead. */
const INACTIVITY_MS = 60_000;

function userMessage(content: string, entryId: EntryId): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content },
    parent_tool_use_id: null,
  };
}

function hasToolUse(frame: SdkFrame): boolean {
  return (
    frame.type === "assistant" &&
    frame.message.content.some((block) => block.type === "tool_use")
  );
}

/** Every top-level tool call's input, in stream order. */
function toolUseInputs(frames: readonly SdkFrame[]): unknown[] {
  return frames.flatMap((frame) =>
    frame.type === "assistant" && frame.parent_tool_use_id === null
      ? frame.message.content.flatMap((block) =>
          block.type === "tool_use" ? [block.input] : [],
        )
      : [],
  );
}

/** The `task_*` system frames' subtypes, in stream order: background
 *  work the session ran. */
function taskFrameSubtypes(frames: readonly SdkFrame[]): string[] {
  return frames.flatMap((frame) =>
    frame.type === "system" && frame.subtype.startsWith("task_")
      ? [frame.subtype]
      : [],
  );
}

const QUERY_EVENTS_FILE = "query-events.jsonl";

interface Capture {
  entries: SessionEntry[];
  /** The query stream in order. */
  frames: SdkFrame[];
  /** Index in `frames` of the frame at which the steer was pushed. */
  steerPushedAt: number;
  turnId: EntryId;
  steerId: EntryId;
}

/** One turn asking for three parallel sleeps; the steer is pushed at the
 *  first tool_use frame; the session ends at the turn's result. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("steer-parallel-tools");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const turnId = newEntryId();
  const steerId = newEntryId();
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
  const frames: SdkFrame[] = [];
  let steerPushedAt = -1;
  let sessionId: SessionId | undefined;
  let inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
  channel.push(userMessage(PARALLEL_TURN, turnId));
  try {
    for await (const frame of liveQuery) {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (steerPushedAt === -1 && hasToolUse(frame)) {
        steerPushedAt = frames.length - 1;
        channel.push(userMessage(STEER, steerId));
      }
      if (frame.type === "result") channel.end();
    }
  } finally {
    clearTimeout(inactivity);
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  assert.notEqual(steerPushedAt, -1, "no tool_use frame");
  const filePath = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(filePath);
  rmSync(cwd, { recursive: true, force: true });
  writeFileSync(
    join(configDir, QUERY_EVENTS_FILE),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { entries, frames, steerPushedAt, turnId, steerId };
}

const capture = runSession();

function apiMessageId(entry: SessionEntry): string | undefined {
  return (entry.message as { id?: string } | undefined)?.id;
}

/** Entry indices of the response that issued the parallel calls: its
 *  assistant entries (one per block, sharing `message.id`) and the
 *  tool_result entries answering them. */
function parallelResponse(
  entries: SessionEntry[],
  frames: SdkFrame[],
  steerPushedAt: number,
): { responseId: string; toolUseCount: number; lastResultIndex: number } {
  const frame = frames[steerPushedAt]!;
  assert.equal(frame.type, "assistant");
  const responseId = frame.message.id;
  const toolUseIds = new Set(
    entries.flatMap((entry) =>
      entry.type === "assistant" && apiMessageId(entry) === responseId
        ? (
            entry.message as { content: { type: string; id?: string }[] }
          ).content
            .filter((block) => block.type === "tool_use")
            .map((block) => block.id!)
        : [],
    ),
  );
  assert.ok(
    toolUseIds.size >= 2,
    `the response issued ${toolUseIds.size} tool call(s); the probe needs parallel calls`,
  );
  let lastResultIndex = -1;
  entries.forEach((entry, index) => {
    if (!isToolResultEntry(entry)) return;
    const blocks = (entry.message as { content: { tool_use_id?: string }[] })
      .content;
    if (blocks.some((block) => toolUseIds.has(block.tool_use_id ?? ""))) {
      lastResultIndex = index;
    }
  });
  assert.notEqual(lastResultIndex, -1, "no tool_result entries");
  return { responseId, toolUseCount: toolUseIds.size, lastResultIndex };
}

test("the CLI files the steer's attachment after the last tool_result of the parallel response, before the next assistant entry", async () => {
  const { entries, frames, steerPushedAt, steerId } = await capture;
  const response = parallelResponse(entries, frames, steerPushedAt);
  console.log(`parallel tool calls: ${response.toolUseCount}`);
  const attachmentIndex = entries.findIndex(
    (entry) => queuedCommandSourceEntryId(entry) === steerId,
  );
  assert.notEqual(attachmentIndex, -1, "steer was not filed as an attachment");
  assert.ok(
    attachmentIndex > response.lastResultIndex,
    `attachment at ${attachmentIndex}, last tool_result at ${response.lastResultIndex}`,
  );
  const nextAssistantIndex = entries.findIndex(
    (entry, index) =>
      index > response.lastResultIndex && entry.type === "assistant",
  );
  assert.notEqual(nextAssistantIndex, -1, "no response after the results");
  assert.ok(
    attachmentIndex < nextAssistantIndex,
    `attachment at ${attachmentIndex}, next assistant entry at ${nextAssistantIndex}`,
  );
});

test("the turn's result lists the prompt, then the folded-in steer", async () => {
  const { frames, turnId, steerId } = await capture;
  const results = frames.filter((frame) => frame.type === "result");
  assert.equal(
    results.length,
    1,
    `results: ${JSON.stringify(results.map(({ subtype, user_message_uuids }) => ({ subtype, user_message_uuids })))}; ` +
      `tool calls: ${JSON.stringify(toolUseInputs(frames))}; ` +
      `task frames: ${JSON.stringify(taskFrameSubtypes(frames))} ` +
      `(frames in ${QUERY_EVENTS_FILE}; turn ${turnId}, steer ${steerId})`,
  );
  assert.deepEqual(results[0]!.user_message_uuids, [turnId, steerId]);
});

test("the next response's first assistant frame carries a new message.id and follows every tool_result of the parallel response", async () => {
  const { frames, steerPushedAt } = await capture;
  const responseId = (frames[steerPushedAt] as { message: { id: string } })
    .message.id;
  const nextResponseAt = frames.findIndex(
    (frame, index) =>
      index > steerPushedAt &&
      frame.type === "assistant" &&
      frame.parent_tool_use_id === null &&
      frame.message.id !== responseId,
  );
  assert.notEqual(nextResponseAt, -1, "no response after the parallel one");
  const topLevelToolResults = frames.filter(
    (frame, index) =>
      index < nextResponseAt &&
      frame.type === "user" &&
      frame.parent_tool_use_id === null &&
      Array.isArray(frame.message.content) &&
      frame.message.content.some((block) => block.type === "tool_result"),
  );
  const toolUseCount = frames.filter(
    (frame) =>
      frame.type === "assistant" &&
      frame.message.id === responseId &&
      hasToolUse(frame),
  ).length;
  assert.equal(
    topLevelToolResults.length,
    toolUseCount,
    "a tool_result of the response arrived after the next response began",
  );
});
