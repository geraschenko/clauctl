import { testEntryId } from "../../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type {
  AgentEvent,
  PermissionRequest,
} from "../../core/protocol/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  entryNotices,
  eventNotices,
  sdkFrameNotices,
} from "./notice-builders.ts";

const ENTRY_ID_1 = testEntryId("00000000-0000-4000-8000-000000000001");

/** A frame the test builds only as far as `sdkFrameNotices` reads. */
const frame = (fields: Record<string, unknown>): SDKMessage =>
  fields as unknown as SDKMessage;

const sdkEvent = (fields: Record<string, unknown>): AgentEvent =>
  ({ kind: "sdkFrame", frame: frame(fields) }) as AgentEvent;

test("a permission ask and its answer each give a notice", () => {
  const request: PermissionRequest = {
    toolUseId: "t1",
    arrivedAt: 0,
    toolName: "Bash",
    input: { command: "ls" },
    suggestions: [],
  };
  assert.deepEqual(
    eventNotices({ kind: "permissionRequested", nodeId: ENTRY_ID_1, request }),
    [{ kind: "notice", notice: "permissionRequested", request }],
  );
  assert.deepEqual(
    eventNotices({
      kind: "permissionResolved",
      nodeId: ENTRY_ID_1,
      toolUseId: "t1",
      toolName: "Bash",
      resolution: { behavior: "cancelled" },
    }),
    [
      {
        kind: "notice",
        notice: "permissionResolved",
        toolUseId: "t1",
        toolName: "Bash",
        resolution: { behavior: "cancelled" },
      },
    ],
  );
});

test("an answered AskUserQuestion gives no notice: its result shows the answer", () => {
  assert.deepEqual(
    eventNotices({
      kind: "permissionResolved",
      nodeId: ENTRY_ID_1,
      toolUseId: "t1",
      toolName: "AskUserQuestion",
      resolution: { behavior: "cancelled" },
    }),
    [],
  );
});

test("frames: a turn stopped early, a reset and user-facing system frames give notices", () => {
  assert.deepEqual(
    sdkFrameNotices(
      frame({ type: "result", is_error: true, subtype: "error_max_turns" }),
    ),
    [{ kind: "notice", notice: "turnFailed", subtype: "error_max_turns" }],
  );
  assert.deepEqual(
    sdkFrameNotices(
      frame({ type: "result", is_error: false, subtype: "success" }),
    ),
    [],
  );
  // An API error: its synthetic assistant entry carries the text.
  assert.deepEqual(
    sdkFrameNotices(
      frame({ type: "result", is_error: true, subtype: "success" }),
    ),
    [],
  );
  assert.deepEqual(sdkFrameNotices(frame({ type: "conversation_reset" })), [
    { kind: "notice", notice: "conversationReset" },
  ]);
  assert.deepEqual(
    sdkFrameNotices(
      frame({ type: "system", subtype: "notification", text: "hello" }),
    ),
    [{ kind: "notice", notice: "notification", text: "hello" }],
  );
  assert.deepEqual(
    sdkFrameNotices(
      frame({
        type: "system",
        subtype: "informational",
        level: "warning",
        content: "careful",
      }),
    ),
    [{ kind: "notice", notice: "informational", content: "careful" }],
  );
  assert.deepEqual(
    sdkFrameNotices(
      frame({
        type: "system",
        subtype: "informational",
        level: "info",
        content: "fyi",
      }),
    ),
    [],
  );
});

test("a model refusal names its fallback model only when it falls back", () => {
  const refusal = (subtype: string): unknown =>
    sdkFrameNotices(
      frame({
        type: "system",
        subtype,
        content: "refused",
        api_refusal_category: null,
        api_refusal_explanation: "why",
        fallback_model: "other",
      }),
    );
  const notice = {
    kind: "notice",
    notice: "modelRefusal",
    content: "refused",
    category: undefined,
    explanation: "why",
  };
  assert.deepEqual(refusal("model_refusal_fallback"), [
    { ...notice, fallbackModel: "other" },
  ]);
  assert.deepEqual(refusal("model_refusal_no_fallback"), [
    { ...notice, fallbackModel: undefined },
  ]);
});

test("entries: informational above info and model refusals give the notices their frames give", () => {
  const systemEntry = (fields: Record<string, unknown>): SessionEntry => ({
    type: "system",
    uuid: ENTRY_ID_1,
    ...fields,
  });
  assert.deepEqual(
    entryNotices(
      systemEntry({
        subtype: "informational",
        level: "warning",
        content: "careful",
      }),
    ),
    [{ kind: "notice", notice: "informational", content: "careful" }],
  );
  assert.deepEqual(
    entryNotices(
      systemEntry({ subtype: "informational", level: "info", content: "fyi" }),
    ),
    [],
  );
  const refusal = {
    content: "refused",
    apiRefusalCategory: "category",
    apiRefusalExplanation: null,
    fallbackModel: "other",
  };
  const notice = {
    kind: "notice",
    notice: "modelRefusal",
    content: "refused",
    category: "category",
    explanation: undefined,
  };
  assert.deepEqual(
    entryNotices(
      systemEntry({ subtype: "model_refusal_fallback", ...refusal }),
    ),
    [{ ...notice, fallbackModel: "other" }],
  );
  assert.deepEqual(
    entryNotices(
      systemEntry({ subtype: "model_refusal_no_fallback", ...refusal }),
    ),
    [{ ...notice, fallbackModel: undefined }],
  );
  assert.deepEqual(entryNotices(systemEntry({ subtype: "turn_duration" })), []);
  assert.deepEqual(
    entryNotices({
      type: "user",
      uuid: ENTRY_ID_1,
      message: { role: "user", content: "hi" },
    }),
    [],
  );
});

test("subagent frames and bookkeeping give no notice", () => {
  assert.deepEqual(
    sdkFrameNotices(
      frame({
        type: "result",
        is_error: true,
        subtype: "error_max_turns",
        parent_tool_use_id: "t1",
      }),
    ),
    [],
  );
  assert.deepEqual(
    eventNotices(sdkEvent({ type: "system", subtype: "init" })),
    [],
  );
  assert.deepEqual(
    eventNotices(sdkEvent({ type: "stream_event", event: {} })),
    [],
  );
  assert.deepEqual(
    eventNotices(
      sdkEvent({ type: "system", subtype: "notification", text: "hello" }),
    ),
    [{ kind: "notice", notice: "notification", text: "hello" }],
  );
});

test("a command_lifecycle frame gives no notice", () => {
  // The crash of 2026-12-05: undeclared by the SDK, it fell through the
  // switch as `undefined`.
  assert.deepEqual(
    sdkFrameNotices({
      type: "command_lifecycle",
      command_uuid: ENTRY_ID_1,
      state: "queued",
      uuid: ENTRY_ID_1,
      session_id: "60d6a525-86a5-4375-975b-a20c33938050",
    }),
    [],
  );
});
