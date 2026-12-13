import { sessionIdN } from "../id-fixtures.ts";
import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState } from "../agent-state/index.ts";
import type { AgentEvent } from "../protocol/index.ts";
import { AnomalyRecorder } from "./anomaly-bundle.ts";

function rawFrameEvent(fields: Record<string, unknown>): AgentEvent {
  return { kind: "sdkFrame", frame: fields as unknown as SDKMessage };
}

function writeBundle(recorder: AnomalyRecorder, dir: string): unknown {
  const path = recorder.write(
    { kind: "head-mismatch", detail: "x" },
    initialAgentState(),
    initialAgentState(),
  );
  return JSON.parse(readFileSync(join(dir, path.split("/").at(-1)!), "utf8"));
}

test("the ring skips stream events and subagent traffic; assistant frames and entries carry their API message id and parent", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "clauctl-anomaly-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const recorder = new AnomalyRecorder(dir);
  const entryId = newEntryId();
  const parentUuid = newEntryId();
  recorder.record(
    rawFrameEvent({ type: "stream_event", parent_tool_use_id: null }),
  );
  recorder.record(
    rawFrameEvent({
      type: "assistant",
      uuid: newEntryId(),
      parent_tool_use_id: "toolu_task",
      message: { id: "msg_sub" },
    }),
  );
  recorder.record(
    rawFrameEvent({
      type: "user",
      uuid: newEntryId(),
      parent_tool_use_id: "toolu_task",
      message: { role: "user", content: [] },
    }),
  );
  recorder.record(
    rawFrameEvent({
      type: "assistant",
      uuid: entryId,
      session_id: sessionIdN(1),
      parent_tool_use_id: null,
      message: { id: "msg_1" },
    }),
  );
  recorder.record({
    kind: "sessionEntry",
    nodeId: entryId,
    twinExpectation: "expected",
    leaf: null,
    awaitingAnchors: [],
    entry: {
      uuid: entryId,
      parentUuid,
      type: "assistant",
      message: { id: "msg_1", role: "assistant", content: [] },
    },
  });
  const bundle = writeBundle(recorder, dir) as {
    recentEvents: Record<string, unknown>[];
  };
  assert.deepEqual(bundle.recentEvents, [
    {
      kind: "sdkFrame",
      type: "assistant",
      uuid: entryId,
      session_id: sessionIdN(1),
      apiMessageId: "msg_1",
    },
    {
      kind: "sessionEntry",
      type: "assistant",
      uuid: entryId,
      apiMessageId: "msg_1",
      parentUuid,
    },
  ]);
});
