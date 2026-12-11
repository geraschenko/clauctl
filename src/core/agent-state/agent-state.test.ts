import type { EntryId, NodeId, SessionId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentState,
  type AgentEvent,
  eventOwnerNode,
  eventNodeId,
} from "../protocol/index.ts";
import { eventStream, expectsSdkTwin } from "./stream-classification.ts";
import { initialAgentState, nextAgentState } from "./next-agent-state.ts";
import { observedSessions } from "./observe-event/index.ts";
import {
  allPendingAsks,
  isIdle,
  isQuiescent,
  leaf,
  querySession,
  settled,
} from "./selectors.ts";
import { freshSessionState } from "./session-state.ts";
import type { SessionEntry } from "../session/file.ts";
import { hasPending, pendingIds } from "../stream-merge.ts";
import {
  entryIdN,
  stampN,
  testEntryId,
  testSessionId,
} from "../id-fixtures.ts";

import { sdkMessage, SESSION_A, SESSION_B } from "./agent-event-fixtures.ts";

/** The hub's stamp on an event whose payload carries no uuid: distinct
 *  per call. */
let stampCounter = 0;
const stamp = (): NodeId => stampN(++stampCounter);

/** A frame event as the hub emits it: stamped iff the frame
 *  carries no uuid. */
function sdkFrameEvent(
  type: Parameters<typeof sdkMessage>[0],
  fields: Record<string, unknown> = {},
  eventStamp: NodeId = stamp(),
): AgentEvent {
  const frame = sdkMessage(type, fields);
  return frame.uuid === undefined
    ? { kind: "sdkFrame", frame, nodeId: eventStamp }
    : { kind: "sdkFrame", frame };
}

/** A tracker event as `TrackedSessionLog` would publish it: the
 *  classification applied, the entry itself the leaf. */
function sessionEntry(
  entry: SessionEntry,
  overrides: Partial<Extract<AgentEvent, { kind: "sessionEntry" }>> = {},
): AgentEvent {
  return {
    kind: "sessionEntry",
    entry,
    twinExpectation: expectsSdkTwin(entry),
    leaf: entry.uuid === undefined ? null : { entryId: entry.uuid },
    awaitingAnchors: [],
    ...overrides,
  };
}

const queryChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "querySessionChanged",
  sessionId,
});
const fileChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId,
});
const rescan = (n: number): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId: SESSION_A,
  nodeId: entryIdN(n),
});
const scanComplete: AgentEvent = {
  kind: "scanComplete",
  nodeId: entryIdN(900),
};
const trackerAnomaly = (
  n: number,
  stream: "query" | "session",
  anomaly: AgentState["anomaly"] & object,
): AgentEvent => ({
  kind: "trackerAnomaly",
  nodeId: entryIdN(n),
  stream,
  anomaly,
  bundlePath: "/daemon/anomaly-t.json",
});

function userMessage(overrides: Partial<SDKUserMessage> = {}): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: "hello" },
    parent_tool_use_id: null,
    ...overrides,
  };
}

/** The prompt is stamped `entryIdN(id)`; the event carries its own stamp,
 *  a query node in its own right. */
function queued(
  id: number,
  overrides: Partial<SDKUserMessage> = {},
  eventStamp: NodeId = stamp(),
): AgentEvent {
  return {
    kind: "userMessageQueued",
    nodeId: eventStamp,
    message: userMessage({ uuid: entryIdN(id), ...overrides }),
  };
}

function dequeued(
  delivery: "turn" | "steer" | "append",
  [first, ...rest]: [number, ...number[]],
): AgentEvent {
  return {
    kind: "userMessageDequeued",
    delivery,
    entryIds: [entryIdN(first), ...rest.map(entryIdN)],
  };
}

/** The hub's construction: SESSION_A announced as the query session before
 *  anything is observed on it. */
const announcedA: AgentState = nextAgentState(
  initialAgentState(),
  queryChanged(SESSION_A),
);

function run(events: AgentEvent[], from = announcedA): AgentState {
  return events.reduce(nextAgentState, from);
}

function queuedIds(state: AgentState): EntryId[] {
  return state.queuedMessages.map((entry) => entry.entryId);
}

test("initial state is idle with empty arrays", () => {
  assert.equal(initialAgentState().activity, "idle");
  assert.deepEqual(initialAgentState().queuedMessages, []);
  assert.deepEqual(initialAgentState().observedPermissionModes, []);
  assert.equal(isIdle(initialAgentState()), true);
});

test("querying message queued while idle → pending", () => {
  const state = run([queued(1)]);
  assert.equal(state.activity, "pending");
  assert.deepEqual(queuedIds(state), [entryIdN(1)]);
  assert.equal(isIdle(state), false);
});

test("non-querying message queued while idle stays idle", () => {
  const state = run([queued(1, { shouldQuery: false })]);
  assert.equal(state.activity, "idle");
  assert.deepEqual(queuedIds(state), [entryIdN(1)]);
  assert.equal(isIdle(state), true);
});

test("turn dequeue removes the entry without changing activity", () => {
  const state = run([queued(1), dequeued("turn", [1])]);
  assert.equal(state.activity, "pending");
  assert.deepEqual(state.queuedMessages, []);
});

test("assistant message confirms the turn started", () => {
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
  ]);
  assert.equal(state.activity, "working");
});

test("result with nothing queued → idle", () => {
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    sdkFrameEvent("result"),
  ]);
  assert.equal(state.activity, "idle");
});

test("result with a querying message still queued → pending, never idle", () => {
  // The about-to-run bucket's dequeue event follows the result on the stream,
  // so at the result the entry is still in the fold's queue.
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    queued(2, { priority: "later" }),
    sdkFrameEvent("result"),
  ]);
  assert.equal(state.activity, "pending");
  assert.deepEqual(queuedIds(state), [entryIdN(2)]);
  const done = run(
    [
      dequeued("turn", [2]),
      sdkFrameEvent("assistant"),
      sdkFrameEvent("result"),
    ],
    state,
  );
  assert.equal(done.activity, "idle");
  assert.deepEqual(done.queuedMessages, []);
});

test("merge accounting: one dequeue for two laters, idle after one result", () => {
  // Regression for the Phase-1 leak: two laters run merged as ONE turn with
  // ONE result; a per-message depth would strand at 1 and never reach idle.
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    queued(2, { priority: "later" }),
    queued(3, { priority: "later" }),
    sdkFrameEvent("result"), // pending: ids 2 and 3 still queued
    dequeued("turn", [2, 3]), // the merged bucket
    sdkFrameEvent("assistant"),
    sdkFrameEvent("result"),
  ]);
  assert.equal(state.activity, "idle");
  assert.deepEqual(state.queuedMessages, []);
});

test("steer dequeue removes entries mid-turn without changing activity", () => {
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    queued(2),
    dequeued("steer", [2]),
  ]);
  assert.equal(state.activity, "working");
  assert.deepEqual(state.queuedMessages, []);
  const done = run([sdkFrameEvent("result")], state);
  assert.equal(done.activity, "idle");
});

test("non-querying entry may sit across idle; append dequeue clears it", () => {
  const state = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    queued(2, { priority: "later", shouldQuery: false }),
    sdkFrameEvent("result"), // Q === 0 → idle, entry 2 still queued
  ]);
  assert.equal(state.activity, "idle");
  assert.deepEqual(queuedIds(state), [entryIdN(2)]);
  const done = run([dequeued("append", [2])], state);
  assert.equal(done.activity, "idle");
  assert.deepEqual(done.queuedMessages, []);
});

test("compact: compacting is exited by result, not assistant output", () => {
  const compactSent: AgentEvent = {
    kind: "compactSent",
    nodeId: stamp(),
    message: userMessage(),
  };
  const compacting = run([compactSent]);
  assert.equal(compacting.activity, "compacting");
  // Assistant output during compaction does not flip to working.
  const still = nextAgentState(compacting, sdkFrameEvent("assistant"));
  assert.equal(still.activity, "compacting");
  const done = nextAgentState(still, sdkFrameEvent("result"));
  assert.equal(done.activity, "idle");
});

test("compact with a later turn queued behind it", () => {
  const state = run([
    { kind: "compactSent", nodeId: stamp(), message: userMessage() },
    queued(1, { priority: "later" }),
    sdkFrameEvent("result"), // compaction finished
  ]);
  assert.equal(state.activity, "pending");
  assert.deepEqual(queuedIds(state), [entryIdN(1)]);
});

test("interruptSent and non-tracking controlApplied only observe their node on query", () => {
  const working = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant", {}, entryIdN(2)),
  ]);
  const before = pendingIds(fileA(working).merge, "query");
  const interrupted = nextAgentState(working, {
    kind: "interruptSent",
    nodeId: entryIdN(3),
  });
  const reloaded = nextAgentState(interrupted, {
    kind: "controlApplied",
    nodeId: entryIdN(4),
    request: { type: "reload-plugins" },
  });
  for (const state of [interrupted, reloaded]) {
    assert.equal(state.activity, working.activity);
    assert.deepEqual(state.queuedMessages, working.queuedMessages);
    assert.equal(state.anomaly, undefined);
  }
  assert.deepEqual(pendingIds(fileA(reloaded).merge, "query"), [
    ...before,
    entryIdN(3),
    entryIdN(4),
  ]);
  assert.deepEqual(fileA(reloaded).merge.nodes[entryIdN(4)]!.excludedFrom, [
    "session",
  ]);
});

test("unexpected result while idle stays idle", () => {
  const state = nextAgentState(announcedA, sdkFrameEvent("result"));
  assert.equal(state.activity, "idle");
});

test("a frame on a session never announced is a merge-error anomaly", () => {
  const state = nextAgentState(initialAgentState(), sdkFrameEvent("result"));
  assert.equal(state.anomaly?.kind, "merge-error");
  assert.match(state.anomaly!.detail, /not announced/);
  assert.deepEqual(state.sessions, {});
});

test("a frame on a retained session that is not the announced one changes nothing but the anomaly", () => {
  const baseState = run([...withQuerySession, queryChanged(SESSION_B)]);
  const state = nextAgentState(baseState, assistantQuery(3));
  assert.equal(state.anomaly?.kind, "merge-error");
  assert.match(state.anomaly!.detail, /not announced/);
  for (const sessionId of [SESSION_A, SESSION_B]) {
    assert.deepEqual(
      state.sessions[sessionId]!.merge,
      baseState.sessions[sessionId]!.merge,
    );
    assert.deepEqual(state.sessions[sessionId]!.observedNodes, []);
  }
});

test("subagent user/assistant messages are observed on query only, with no other effect", () => {
  const working = run([
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
  ]);
  // A subagent assistant must not overwrite lastUsage, advance the leaf, or
  // clear the delivered hold; same for a subagent user message or
  // stream_event. None of their ids can meet an entry in this file, so
  // each is excluded from session.
  const afterSub = run(
    [
      sdkFrameEvent("assistant", {
        parent_tool_use_id: "tool-1",
        uuid: entryIdN(0xaa),
        message: {
          content: [],
          usage: { input_tokens: 999, output_tokens: 999 },
        },
      }),
      sdkFrameEvent("stream_event", {
        parent_tool_use_id: "tool-1",
        uuid: entryIdN(0xac),
        event: { type: "message_start" },
      }),
      {
        kind: "sdkFrame",
        frame: userMessage({
          parent_tool_use_id: "tool-1",
          uuid: entryIdN(0xab),
          session_id: SESSION_A,
        }) as SDKMessage,
      },
    ],
    working,
  );
  assert.equal(afterSub.activity, working.activity);
  assert.equal(afterSub.anomaly, undefined);
  assert.equal(fileA(afterSub).lastUsage?.input_tokens, 5);
  assert.equal(fileA(afterSub).pendingLeaf, fileA(working).pendingLeaf);
  assert.deepEqual(pendingIds(fileA(afterSub).merge, "query"), [
    ...pendingIds(fileA(working).merge, "query"),
    entryIdN(0xaa),
    entryIdN(0xac),
    entryIdN(0xab),
  ]);
  for (const id of [entryIdN(0xaa), entryIdN(0xac), entryIdN(0xab)]) {
    assert.deepEqual(fileA(afterSub).merge.nodes[id]!.excludedFrom, [
      "session",
    ]);
  }
});

test("compact_boundary with post_tokens becomes lastUsage; without, drops it", () => {
  const working = run([sdkFrameEvent("assistant")]);
  assert.equal(querySession(working)?.lastUsage?.input_tokens, 5);
  const updated = nextAgentState(
    working,
    sdkFrameEvent("system", {
      subtype: "compact_boundary",
      compact_metadata: {
        trigger: "auto",
        pre_tokens: 150_000,
        post_tokens: 12_000,
      },
    }),
  );
  assert.deepEqual(querySession(updated)?.lastUsage, {
    input_tokens: 12_000,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  });
  const dropped = nextAgentState(
    working,
    sdkFrameEvent("system", {
      subtype: "compact_boundary",
      compact_metadata: { trigger: "manual", pre_tokens: 150_000 },
    }),
  );
  assert.equal(querySession(dropped)?.lastUsage, undefined);
  assert.equal("lastUsage" in querySession(dropped)!, false);
});

test("other message types do not change activity or the queue", () => {
  const pendingTurn = run([queued(1)]);
  for (const event of [
    sdkFrameEvent("system"),
    sdkFrameEvent("stream_event"),
  ]) {
    const state = nextAgentState(pendingTurn, event);
    assert.equal(state.activity, "pending");
    assert.deepEqual(state.queuedMessages, pendingTurn.queuedMessages);
  }
});

test("invariant: idle implies no querying entries across a busy scenario", () => {
  const events: AgentEvent[] = [
    queued(1),
    dequeued("turn", [1]),
    sdkFrameEvent("assistant"),
    queued(2, { priority: "later" }),
    queued(3), // demotable, steered mid-turn
    dequeued("steer", [3]),
    sdkFrameEvent("result"),
    dequeued("turn", [2]),
    sdkFrameEvent("assistant"),
    sdkFrameEvent("result"),
  ];
  let state = initialAgentState();
  for (const event of events) {
    state = nextAgentState(state, event);
    if (state.activity === "idle") {
      assert.equal(
        state.queuedMessages.filter(
          (entry) => entry.message.shouldQuery !== false,
        ).length,
        0,
      );
    }
  }
  assert.equal(state.activity, "idle");
  assert.deepEqual(state.queuedMessages, []);
});

// --- tasks and permission asks -----------------------------------------------

function permissionRequested(
  toolUseId: string,
  agentId?: string,
  arrivedAt = 0,
): AgentEvent {
  return {
    kind: "permissionRequested",
    nodeId: stamp(),
    request: {
      toolUseId,
      toolName: "Bash",
      input: { command: "ls" },
      arrivedAt,
      suggestions: [],
      ...(agentId !== undefined && { agentId }),
    },
  };
}

const permissionResolved = (toolUseId: string): AgentEvent => ({
  kind: "permissionResolved",
  nodeId: stamp(),
  toolUseId,
  toolName: "Bash",
  resolution: { behavior: "cancelled" },
});

const taskStarted = (
  taskId: string,
  fields: Record<string, unknown> = {},
): AgentEvent =>
  sdkFrameEvent("system", {
    subtype: "task_started",
    task_id: taskId,
    description: `task ${taskId}`,
    uuid: undefined,
    ...fields,
  });

const taskUpdated = (
  taskId: string,
  patch: Record<string, unknown>,
): AgentEvent =>
  sdkFrameEvent("system", {
    subtype: "task_updated",
    task_id: taskId,
    patch,
    uuid: undefined,
  });

test("task lifecycle: started → live, paused/backgrounded merge, terminal status ends it in place", () => {
  const started = run([
    taskStarted("t1", { is_backgrounded: true, subagent_type: "Explore" }),
  ]);
  assert.deepEqual(started.tasks, [
    {
      taskId: "t1",
      description: "task t1",
      subagentType: "Explore",
      background: true,
      status: "running",
      pendingPermissions: [],
      unresolvedToolUses: [],
    },
  ]);
  assert.equal(isIdle(started), true);
  assert.equal(isQuiescent(started), false);
  const paused = run([taskUpdated("t1", { status: "paused" })], started);
  assert.equal(paused.tasks[0]!.status, "paused");
  const ended = run([taskUpdated("t1", { status: "completed" })], paused);
  assert.deepEqual(
    ended.tasks.map((task) => [task.taskId, task.status]),
    [["t1", "completed"]],
  );
  assert.equal(isQuiescent(ended), true);
  // An ambient task (no tool use) and an update for an unknown task are noise.
  assert.deepEqual(run([taskStarted("amb", { ambient: true })]).tasks, []);
  assert.deepEqual(
    run([taskUpdated("ghost", { status: "running" })]).tasks,
    [],
  );
});

test("task_notification ends a task in place and drops its asks", () => {
  const state = run([
    taskStarted("t1"),
    permissionRequested("toolu_1", "t1"),
    sdkFrameEvent("system", {
      subtype: "task_notification",
      task_id: "t1",
      status: "completed",
      uuid: undefined,
    }),
  ]);
  assert.deepEqual(
    state.tasks.map((task) => [task.status, task.pendingPermissions]),
    [["completed", []]],
  );
  assert.deepEqual(allPendingAsks(state), []);
});

test("allPendingAsks is first come first served: a later main-agent ask queues behind a task's ask", () => {
  const state = run([
    taskStarted("t1"),
    permissionRequested("toolu_task", "t1", 1),
    permissionRequested("toolu_main", undefined, 2),
  ]);
  assert.deepEqual(
    allPendingAsks(state).map((ask) => ask.request.toolUseId),
    ["toolu_task", "toolu_main"],
  );
});

test("asks route to their task or the main list; same-millisecond asks list main first", () => {
  const state = run([
    taskStarted("t1"),
    permissionRequested("toolu_task", "t1"),
    permissionRequested("toolu_main"),
  ]);
  assert.deepEqual(
    state.pendingPermissions.map((request) => request.toolUseId),
    ["toolu_main"],
  );
  assert.deepEqual(
    state.tasks[0]!.pendingPermissions.map((request) => request.toolUseId),
    ["toolu_task"],
  );
  assert.deepEqual(
    allPendingAsks(state).map((ask) => [
      ask.request.toolUseId,
      ask.task?.taskId,
    ]),
    [
      ["toolu_main", undefined],
      ["toolu_task", "t1"],
    ],
  );
  assert.equal(state.anomaly, undefined);
  const resolved = run(
    [permissionResolved("toolu_task"), permissionResolved("toolu_main")],
    state,
  );
  assert.deepEqual(allPendingAsks(resolved), []);
  assert.equal(resolved.tasks.length, 1);
  // Resolving an unknown id only observes the event's node.
  const unknown = run([permissionResolved("toolu_none")], resolved);
  assert.equal(unknown.pendingPermissions, resolved.pendingPermissions);
  assert.equal(unknown.tasks, resolved.tasks);
});

test("an ask naming a task that is not live lands on main with a classification anomaly", () => {
  const state = run([permissionRequested("toolu_x", "nope")]);
  assert.deepEqual(
    state.pendingPermissions.map((request) => request.toolUseId),
    ["toolu_x"],
  );
  assert.equal(state.anomaly?.kind, "classification");
  assert.match(state.anomaly!.detail, /toolu_x names task nope/);
});

// --- session / model / permission-mode observation ---------------------------

function init(fields: Record<string, unknown> = {}): AgentEvent {
  return sdkFrameEvent("system", {
    subtype: "init",
    model: "opus",
    cwd: "/work",
    permissionMode: "default",
    uuid: undefined,
    ...fields,
  });
}

test("conversation_reset preserves queued work and activity", () => {
  const before: AgentState = {
    ...announcedA,
    activity: "working",
    queuedMessages: [
      { entryId: entryIdN(2), message: userMessage({ priority: "later" }) },
    ],
  };
  const state = nextAgentState(
    before,
    sdkFrameEvent("conversation_reset", {
      new_conversation_id: "new-session",
    }),
  );
  assert.deepEqual(queuedIds(state), [entryIdN(2)]);
  assert.equal(state.activity, "working");
});

test("querySessionChanged sets the query session; system/init sets model, cwd, and observes the mode", () => {
  assert.equal(initialAgentState().querySessionId, undefined);
  assert.equal(announcedA.querySessionId, SESSION_A);
  const state = run([init()]);
  assert.equal(state.model, "opus");
  assert.equal(state.cwd, "/work");
  assert.equal(state.permissionMode, "default");
  assert.deepEqual(state.observedPermissionModes, ["default"]);
});

// A resumed session can fork: the query moves to a new session id whose
// file never contains the resumed file's leaf. The leaf is per file, so
// the announcement moves the query file and the leaf follows.
test("querySessionChanged to a different session id moves the query file; the leaf follows", () => {
  const forked = testSessionId("aaaaaaaa-0000-0000-0000-00000000000f");
  const seeded: AgentState = {
    ...initialAgentState(),
    querySessionId: SESSION_A,
    sessions: {
      [SESSION_A]: {
        ...freshSessionState(),
        treeLeaf: {
          entryId: testEntryId("00000000-0000-0000-0000-00000000000a"),
        },
      },
    },
  };
  assert.deepEqual(leaf(seeded), {
    entryId: "00000000-0000-0000-0000-00000000000a",
  });
  const state = nextAgentState(seeded, queryChanged(forked));
  assert.equal(state.querySessionId, forked);
  assert.equal(leaf(state), null);
  assert.deepEqual(leaf(nextAgentState(seeded, init())), {
    entryId: "00000000-0000-0000-0000-00000000000a",
  });
});

test("system/status with a permissionMode observes it; without one, no change", () => {
  const state = run([
    init(),
    sdkFrameEvent("system", { subtype: "status", permissionMode: "plan" }),
  ]);
  assert.equal(state.permissionMode, "plan");
  assert.deepEqual(state.observedPermissionModes, ["default", "plan"]);
  const unchanged = nextAgentState(
    state,
    sdkFrameEvent("system", { subtype: "status" }),
  );
  assert.equal(unchanged.permissionMode, "plan");
  assert.deepEqual(unchanged.observedPermissionModes, ["default", "plan"]);
});

test("observedPermissionModes is duplicate-free, first-observed order", () => {
  const state = run([
    init(),
    sdkFrameEvent("system", { subtype: "status", permissionMode: "plan" }),
    sdkFrameEvent("system", { subtype: "status", permissionMode: "default" }),
  ]);
  assert.equal(state.permissionMode, "default");
  assert.deepEqual(state.observedPermissionModes, ["default", "plan"]);
});

test("controlApplied set-model updates model; undefined means SDK default", () => {
  const state = run([
    init(),
    {
      kind: "controlApplied",
      nodeId: stamp(),
      request: { type: "set-model", model: "sonnet" },
    },
  ]);
  assert.equal(state.model, "sonnet");
  const reset = nextAgentState(state, {
    kind: "controlApplied",
    nodeId: stamp(),
    request: { type: "set-model" },
  });
  assert.equal(reset.model, undefined);
});

test("controlApplied apply-flag-settings folds effortLevel; null unsets", () => {
  const applied = (settings: {
    effortLevel?: "low" | "medium" | "high" | "xhigh" | null;
  }): AgentEvent => ({
    kind: "controlApplied",
    nodeId: stamp(),
    request: { type: "apply-flag-settings", settings },
  });
  const state = run([applied({ effortLevel: "xhigh" })]);
  assert.equal(state.effortLevel, "xhigh");
  // Settings without the key leave the level alone.
  assert.equal(nextAgentState(state, applied({})).effortLevel, "xhigh");
  const unset = nextAgentState(state, applied({ effortLevel: null }));
  assert.equal(unset.effortLevel, undefined);
  assert.equal("effortLevel" in unset, false);
});

test("controlApplied set-permission-mode observes the mode", () => {
  const state = run([
    {
      kind: "controlApplied",
      nodeId: stamp(),
      request: { type: "set-permission-mode", mode: "acceptEdits" },
    },
  ]);
  assert.equal(state.permissionMode, "acceptEdits");
  assert.deepEqual(state.observedPermissionModes, ["acceptEdits"]);
});

// --- prompt identity ---------------------------------------------------------
// A prompt's dequeue is its `query` observation under the stamped uuid
// (entryIdN(n) here); its file entry — a merged run's under the last id, a
// steer's `queued_command` attachment naming it as source_uuid — is the
// `session` one. `withQuerySession` makes SESSION_A (announced by
// `announcedA`) the tracked file too, scanned: its start node resolves and
// nothing pends.

const withQuerySession: AgentEvent[] = [
  init(),
  fileChanged(SESSION_A),
  scanComplete,
];
const steerEntry = (n: number, source: number): AgentEvent =>
  sessionEntry({
    type: "attachment",
    uuid: entryIdN(n),
    attachment: {
      type: "queued_command",
      prompt: "steer text",
      source_uuid: entryIdN(source),
    },
  });
const resolvedIds = (state: AgentState): NodeId[] =>
  fileA(state).resolvedNodes.map((node) => node.id);

test("turn dequeue observes the run key on query and holds it as the pending leaf until its entry", () => {
  const dequeuedState = run([
    ...withQuerySession,
    queued(1),
    queued(2),
    dequeued("turn", [1, 2]),
  ]);
  assert.deepEqual(dequeuedState.queuedMessages, []);
  const file = fileA(dequeuedState);
  assert.deepEqual(pendingIds(file.merge, "query"), [entryIdN(2)]);
  assert.equal(file.pendingLeaf, entryIdN(2));
  assert.deepEqual(leaf(dequeuedState), { entryId: entryIdN(2) });
  assert.equal(settled(dequeuedState), false);
  const filed = nextAgentState(dequeuedState, promptEntry(2));
  assert.deepEqual(fileA(filed).merge.nodes, {});
  assert.equal(fileA(filed).pendingLeaf, null);
  assert.deepEqual(resolvedIds(filed), [entryIdN(2)]);
  assert.equal(settled(filed), true);
  assert.equal(filed.anomaly, undefined);
});

test("append dequeue observes like a turn; a dequeue without a query session only leaves the queue", () => {
  const appended = run([
    ...withQuerySession,
    queued(1, { shouldQuery: false }),
    dequeued("append", [1]),
  ]);
  assert.deepEqual(pendingIds(fileA(appended).merge, "query"), [entryIdN(1)]);
  const sessionless = run(
    [queued(1), dequeued("turn", [1])],
    initialAgentState(),
  );
  assert.deepEqual(sessionless.queuedMessages, []);
  assert.deepEqual(sessionless.sessions, {});
  assert.equal(sessionless.anomaly?.kind, "merge-error");
});

test("a prompt entry ahead of its dequeue pends on session, not excluded from query; the dequeue resolves it", () => {
  const ahead = run([...withQuerySession, queued(1), promptEntry(1)]);
  assert.deepEqual(pendingIds(fileA(ahead).merge, "session"), [entryIdN(1)]);
  assert.equal(ahead.anomaly, undefined);
  const caughtUp = nextAgentState(ahead, dequeued("turn", [1]));
  assert.deepEqual(fileA(caughtUp).merge.nodes, {});
  assert.equal(fileA(caughtUp).pendingLeaf, null);
  assert.deepEqual(resolvedIds(caughtUp), [entryIdN(1)]);
  assert.equal(caughtUp.anomaly, undefined);
});

test("an event's owner node is its identity, except a steer attachment's, which is the steered prompt's", () => {
  assert.equal(eventOwnerNode(promptEntry(2)), entryIdN(2));
  assert.equal(eventOwnerNode(steerEntry(5, 1)), entryIdN(1));
  assert.equal(eventNodeId(steerEntry(5, 1)), entryIdN(5));
});

// A refused slash command (tests/sdk/refused-slash-command.test.ts): its
// line is an entry under a fresh uuid naming the stamped one in
// `submitUuid`; its output is that entry's child, twinned with a frame.
test("a refused command's line resolves its prompt's dequeue; its own node expects no frame", () => {
  const commandLine = sessionEntry({
    type: "system",
    subtype: "local_command",
    content: "/remote-control",
    uuid: entryIdN(5),
    submitUuid: entryIdN(1),
  });
  assert.equal(eventOwnerNode(commandLine), entryIdN(1));
  assert.equal(eventNodeId(commandLine), entryIdN(5));
  const refused = run([
    ...withQuerySession,
    queued(1),
    dequeued("turn", [1]),
    assistantQuery(6),
    commandLine,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      content: "<local-command-stdout>refused</local-command-stdout>",
      uuid: entryIdN(6),
      parentUuid: entryIdN(5),
    }),
  ]);
  assert.equal(refused.anomaly, undefined);
  assert.deepEqual(fileA(refused).merge.nodes, {});
  assert.equal(settled(refused), true);
});

test("each steer dequeue observes its uuid without predicting a leaf; each attachment's source_uuid resolves its own", () => {
  const steered = run([
    ...withQuerySession,
    queued(1),
    queued(2),
    dequeued("steer", [1]),
    dequeued("steer", [2]),
  ]);
  const file = fileA(steered);
  assert.deepEqual(pendingIds(file.merge, "query"), [entryIdN(1), entryIdN(2)]);
  assert.equal(file.pendingLeaf, null);
  const one = nextAgentState(steered, steerEntry(5, 1));
  assert.deepEqual(pendingIds(fileA(one).merge, "query"), [entryIdN(2)]);
  assert.deepEqual(resolvedIds(one), [entryIdN(1), entryIdN(5)]);
  const both = nextAgentState(one, steerEntry(6, 2));
  assert.deepEqual(fileA(both).merge.nodes, {});
  assert.equal(both.anomaly, undefined);
});

test("an attachment ahead of its steer dequeue pends its source on session and its own uuid behind it; the dequeue resolves both", () => {
  const ahead = run([...withQuerySession, queued(1), steerEntry(5, 1)]);
  assert.deepEqual(pendingIds(fileA(ahead).merge, "session"), [
    entryIdN(1),
    entryIdN(5),
  ]);
  assert.deepEqual(resolvedIds(ahead), []);
  const caughtUp = nextAgentState(ahead, dequeued("steer", [1]));
  assert.deepEqual(fileA(caughtUp).merge.nodes, {});
  assert.deepEqual(resolvedIds(caughtUp), [entryIdN(1), entryIdN(5)]);
  assert.equal(caughtUp.anomaly, undefined);
});

const observedNodes = (state: AgentState): readonly NodeId[] =>
  fileA(state).observedNodes;

test("a fold step publishes the nodes of its event that the merge took, and the next step starts without them", () => {
  const stateAfterFrame = run([...withQuerySession, assistantQuery(3)]);
  assert.deepEqual(observedNodes(stateAfterFrame), [entryIdN(3)]);
  const stateAfterEntry = nextAgentState(
    stateAfterFrame,
    assistantEntryEvent(3),
  );
  assert.deepEqual(observedNodes(stateAfterEntry), [entryIdN(3)]);
  assert.deepEqual(resolvedIds(stateAfterEntry), [entryIdN(3)]);
  const stateAfterNextFrame = nextAgentState(
    stateAfterEntry,
    assistantQuery(4),
  );
  assert.deepEqual(observedNodes(stateAfterNextFrame), [entryIdN(4)]);
});

test("a steer attachment publishes both its nodes; the dequeue that resolves them publishes only its own", () => {
  const ahead = run([...withQuerySession, queued(1), steerEntry(5, 1)]);
  assert.deepEqual(observedNodes(ahead), [entryIdN(1), entryIdN(5)]);
  const caughtUp = nextAgentState(ahead, dequeued("steer", [1]));
  assert.deepEqual(observedNodes(caughtUp), [entryIdN(1)]);
  assert.deepEqual(resolvedIds(caughtUp), [entryIdN(1), entryIdN(5)]);
});

test("an observation the merge refuses is an anomaly and is not published", () => {
  const stateAfterFrame = run([...withQuerySession, assistantQuery(3)]);
  const stateAfterRepeat = nextAgentState(stateAfterFrame, assistantQuery(3));
  assert.equal(stateAfterRepeat.anomaly?.kind, "merge-error");
  assert.deepEqual(observedNodes(stateAfterRepeat), []);
  const stateAfterUnannouncedFrame = nextAgentState(
    run([...withQuerySession, queryChanged(SESSION_B)]),
    assistantQuery(3),
  );
  assert.equal(stateAfterUnannouncedFrame.anomaly?.kind, "merge-error");
  assert.deepEqual(observedNodes(stateAfterUnannouncedFrame), []);
});

test("historical prompt and attachment entries (no queued id) are session-only and resolve at once", () => {
  const state = run([...withQuerySession, promptEntry(3), steerEntry(5, 7)]);
  assert.deepEqual(fileA(state).merge.nodes, {});
  assert.equal(state.anomaly, undefined);
});

test("dequeue ids not present in queuedMessages still observe: the entry may already have passed", () => {
  const state = run([
    ...withQuerySession,
    queued(1),
    dequeued("turn", [1, 99]),
  ]);
  assert.deepEqual(state.queuedMessages, []);
  assert.deepEqual(pendingIds(fileA(state).merge, "query"), [entryIdN(99)]);
});

/** A `/clear` reset naming its prompt `entryIdN(prompt)`; the reset's own
 *  stamp is `entryIdN(4)`. */
const clearReset = (prompt: number): AgentEvent =>
  sdkFrameEvent(
    "conversation_reset",
    {
      new_conversation_id: "x",
      trigger: "clear",
      user_message_uuid: entryIdN(prompt),
    },
    entryIdN(4),
  );

test("conversation_reset excludes the prompt it names from the old file; its own stamp follows", () => {
  const state = run([
    ...withQuerySession,
    queued(1),
    dequeued("turn", [1]),
    clearReset(1),
  ]);
  assert.deepEqual(fileA(state).merge.nodes, {});
  assert.equal(fileA(state).pendingLeaf, null);
  assert.deepEqual(resolvedIds(state), [entryIdN(1), entryIdN(4)]);
  assert.equal(state.anomaly, undefined);
});

test("conversation_reset's exclusion resolves in stream order, behind earlier pending ids", () => {
  const reset = run([
    ...withQuerySession,
    assistantQuery(3),
    queued(1, {}, entryIdN(5)),
    dequeued("turn", [1]),
    clearReset(1),
  ]);
  assert.deepEqual(pendingIds(fileA(reset).merge, "query"), [
    entryIdN(3),
    entryIdN(5),
    entryIdN(1),
    entryIdN(4),
  ]);
  assert.deepEqual(fileA(reset).merge.nodes[entryIdN(1)]!.excludedFrom, [
    "session",
  ]);
  const caughtUp = nextAgentState(reset, assistantEntryEvent(3));
  assert.deepEqual(fileA(caughtUp).merge.nodes, {});
  assert.deepEqual(resolvedIds(caughtUp), [
    entryIdN(3),
    entryIdN(5),
    entryIdN(1),
    entryIdN(4),
  ]);
  assert.equal(caughtUp.anomaly, undefined);
});

test("conversation_reset excludes only the prompt it names: a later pending id still awaits the file", () => {
  const reset = run([
    ...withQuerySession,
    queued(1, {}, entryIdN(5)),
    dequeued("turn", [1]),
    assistantQuery(3),
    clearReset(1),
  ]);
  assert.deepEqual(resolvedIds(reset), [entryIdN(1)]);
  assert.deepEqual(pendingIds(fileA(reset).merge, "query"), [
    entryIdN(3),
    entryIdN(4),
  ]);
  assert.deepEqual(fileA(reset).merge.nodes[entryIdN(3)]!.excludedFrom, []);
  assert.equal(reset.anomaly, undefined);
});

test("conversation_reset naming no pending prompt resolves only its own stamp", () => {
  for (const reset of [
    clearReset(1),
    sdkFrameEvent(
      "conversation_reset",
      { new_conversation_id: "x", trigger: "plan_mode_exit" },
      entryIdN(4),
    ),
  ]) {
    const state = run([...withQuerySession, reset]);
    assert.deepEqual(fileA(state).merge.nodes, {});
    assert.deepEqual(resolvedIds(state), [entryIdN(4)]);
    assert.equal(state.anomaly, undefined);
  }
});

test("contextChanged is a session node that resolves behind the entry it followed; the tip it carries is folded from that entry", () => {
  const ahead = run([...withQuerySession, assistantEntryEvent(2)]);
  const changed = nextAgentState(ahead, {
    kind: "contextChanged",
    nodeId: entryIdN(9),
    boundary: entryIdN(7),
    leaf: { entryId: entryIdN(2) },
  });
  assert.deepEqual(pendingIds(fileA(changed).merge, "session"), [
    entryIdN(2),
    entryIdN(9),
  ]);
  assert.equal(leaf(changed), leaf(ahead));
  const caughtUp = nextAgentState(changed, assistantQuery(2));
  assert.deepEqual(resolvedIds(caughtUp), [entryIdN(2), entryIdN(9)]);
  assert.equal(caughtUp.anomaly, undefined);
});

const shutdown: AgentEvent = {
  kind: "shutdown",
  nodeId: entryIdN(9),
  reason: "test",
};

test("shutdown is a query node of every session that resolves behind the query tail", () => {
  const state = run([...withQuerySession, assistantQuery(2), shutdown]);
  assert.deepEqual(pendingIds(fileA(state).merge, "query"), [
    entryIdN(2),
    entryIdN(9),
  ]);
  assert.deepEqual(pendingIds(fileA(state).merge, "session"), []);
  const done = nextAgentState(state, assistantEntryEvent(2));
  assert.deepEqual(resolvedIds(done), [entryIdN(2), entryIdN(9)]);
  assert.equal(done.anomaly, undefined);
});

test("shutdown leaves a session-pending id alone: it resolves in its own step, the entry still awaits its query twin", () => {
  const state = run([...withQuerySession, assistantEntryEvent(3), shutdown]);
  assert.deepEqual(resolvedIds(state), [entryIdN(9)]);
  assert.deepEqual(pendingIds(fileA(state).merge, "session"), [entryIdN(3)]);
  assert.equal(state.anomaly, undefined);
});

// --- merge rules (spec, Fold rules) ------------------------------------------
// Ids: entryIdN(n); assistant messages/entries are shared, system/init is
// query-only, a user prompt entry is session-only.

const assistantQuery = (n: number, usage = 5): AgentEvent =>
  sdkFrameEvent("assistant", {
    uuid: entryIdN(n),
    message: {
      content: [],
      usage: { input_tokens: usage, output_tokens: 7 },
      model: "q",
    },
  });
const assistantEntryEvent = (
  n: number,
  overrides: Partial<Extract<AgentEvent, { kind: "sessionEntry" }>> = {},
): AgentEvent =>
  sessionEntry({ type: "assistant", uuid: entryIdN(n) }, overrides);
const promptEntry = (n: number): AgentEvent =>
  sessionEntry({
    type: "user",
    uuid: entryIdN(n),
    message: { role: "user", content: "hi" },
  });

function fileA(state: AgentState) {
  const file = state.sessions[SESSION_A];
  assert.notEqual(file, undefined);
  return file!;
}

test("querySessionChanged creates the file headed by its start node; query-only ids pend behind it until sessionFileChanged resolves the start", () => {
  assert.deepEqual(pendingIds(fileA(announcedA).merge, "query"), [SESSION_A]);
  assert.equal(settled(announcedA), true);
  const state = run([init({ uuid: entryIdN(1) })]);
  assert.deepEqual(pendingIds(fileA(state).merge, "query"), [
    SESSION_A,
    entryIdN(1),
  ]);
  assert.equal(settled(state), true);
  assert.equal(state.anomaly, undefined);
  const started = nextAgentState(state, fileChanged(SESSION_A));
  assert.deepEqual(fileA(started).merge.nodes, {});
  assert.deepEqual(resolvedIds(started), [SESSION_A, entryIdN(1)]);
  assert.equal(started.anomaly, undefined);
});

test("a second session's start pends its frames until the follower moves to it", () => {
  const state = run([
    ...withQuerySession,
    queryChanged(SESSION_B),
    sdkFrameEvent("assistant", { uuid: entryIdN(3), session_id: SESSION_B }),
  ]);
  assert.equal(state.querySessionId, SESSION_B);
  assert.equal(state.fileSessionId, SESSION_A);
  const fileB = state.sessions[SESSION_B]!;
  assert.deepEqual(pendingIds(fileB.merge, "query"), [SESSION_B, entryIdN(3)]);
  assert.equal(settled(state), false);
  const switched = nextAgentState(state, fileChanged(SESSION_B));
  assert.deepEqual(
    switched.sessions[SESSION_B]!.resolvedNodes.map((node) => node.id),
    [SESSION_B],
  );
  assert.deepEqual(pendingIds(switched.sessions[SESSION_B]!.merge, "query"), [
    entryIdN(3),
  ]);
  assert.equal(switched.anomaly, undefined);
});

test("a shared query id pends on session and is the leaf until its entry resolves it", () => {
  const unsettled = run([assistantQuery(2)]);
  const file = fileA(unsettled);
  assert.equal(hasPending(file.merge, "query"), true);
  assert.equal(file.pendingLeaf, entryIdN(2));
  assert.deepEqual(leaf(unsettled), { entryId: entryIdN(2) });
  assert.equal(settled(unsettled), false);
  assert.equal(file.lastUsage?.input_tokens, 5);
  assert.equal(file.model, "q");

  const logLeaf = { entryId: entryIdN(2), viaBoundary: entryIdN(9) };
  const resolved = run(
    [
      fileChanged(SESSION_A),
      scanComplete,
      assistantEntryEvent(2, {
        leaf: logLeaf,
        lastAssistant: {
          usage: { input_tokens: 9, output_tokens: 1 } as never,
          model: "m",
        },
      }),
    ],
    unsettled,
  );
  const settledFile = fileA(resolved);
  assert.deepEqual(settledFile.merge.nodes, {});
  assert.equal(settledFile.pendingLeaf, null);
  assert.deepEqual(leaf(resolved), logLeaf);
  assert.equal(settled(resolved), true);
  assert.equal(settledFile.lastUsage?.input_tokens, 9);
  assert.equal(settledFile.model, "m");
  assert.equal(resolved.anomaly, undefined);
});

test("log entries ahead of the query stream keep the file settled; the frame resolves them", () => {
  const ahead = run([
    init({ uuid: entryIdN(1) }),
    fileChanged(SESSION_A),
    scanComplete,
    promptEntry(3),
    assistantEntryEvent(2),
  ]);
  assert.deepEqual(pendingIds(fileA(ahead).merge, "session"), [entryIdN(2)]);
  assert.equal(settled(ahead), true);
  const caughtUp = nextAgentState(ahead, assistantQuery(2));
  assert.deepEqual(fileA(caughtUp).merge.nodes, {});
  assert.equal(caughtUp.anomaly, undefined);
});

test("scan: entries before the first query-reported id are excluded from query; meeting one ends the exclusion", () => {
  const state = run([
    assistantQuery(3),
    fileChanged(SESSION_A),
    assistantEntryEvent(1),
    assistantEntryEvent(3),
    assistantEntryEvent(4),
  ]);
  const file = fileA(state);
  assert.equal(file.scanExcluded, false);
  assert.deepEqual(pendingIds(file.merge, "session"), [entryIdN(4)]);
  assert.equal(file.pendingLeaf, null);
  assert.equal(settled(state), true);
  const done = run([scanComplete, assistantQuery(4)], state);
  assert.deepEqual(fileA(done).merge.nodes, {});
  assert.equal(done.anomaly, undefined);
});

test("log-side usage, model and version apply only once the file is settled", () => {
  const evidence = {
    lastAssistant: {
      usage: { input_tokens: 9, output_tokens: 1 } as never,
      model: "m",
    },
  };
  const unsettled = run([
    assistantQuery(2),
    assistantQuery(5),
    fileChanged(SESSION_A),
    scanComplete,
    sessionEntry(
      { type: "assistant", uuid: entryIdN(2), version: "9.9.9" },
      evidence,
    ),
  ]);
  assert.equal(settled(unsettled), false);
  assert.equal(fileA(unsettled).lastUsage?.input_tokens, 5);
  assert.equal(fileA(unsettled).model, "q");
  assert.equal(unsettled.claudeCodeVersion, undefined);

  const settledState = nextAgentState(
    unsettled,
    sessionEntry(
      { type: "assistant", uuid: entryIdN(5), version: "9.9.9" },
      evidence,
    ),
  );
  assert.equal(fileA(settledState).lastUsage?.input_tokens, 9);
  assert.equal(fileA(settledState).model, "m");
  assert.equal(settledState.claudeCodeVersion, "9.9.9");

  // Absent log evidence unsets both.
  const cleared = nextAgentState(settledState, promptEntry(6));
  assert.equal("lastUsage" in fileA(cleared), false);
  assert.equal("model" in fileA(cleared), false);
});

test("awaiting anchors keep the file unsettled", () => {
  const waiting = run([
    init({ uuid: entryIdN(1) }),
    fileChanged(SESSION_A),
    scanComplete,
    promptEntry(3),
    sessionEntry(
      { type: "system", subtype: "compact_boundary", uuid: entryIdN(7) },
      {
        awaitingAnchors: [entryIdN(7)],
      },
    ),
  ]);
  assert.equal(settled(waiting), false);
  const anchored = nextAgentState(waiting, promptEntry(8));
  assert.equal(settled(anchored), true);
});

test("a duplicate query observation is a merge-error anomaly; the message still folds and the next fold clears it", () => {
  const state = run([assistantQuery(2), assistantQuery(2, 6)]);
  assert.equal(state.anomaly?.kind, "merge-error");
  assert.ok(state.anomaly?.detail.includes(entryIdN(2)));
  assert.equal(fileA(state).lastUsage?.input_tokens, 6);
  assert.equal(nextAgentState(state, assistantQuery(3)).anomaly, undefined);
});

test("a log entry for an id the classification excluded from session is a classification anomaly", () => {
  const state = run([
    assistantQuery(2),
    init({ uuid: entryIdN(1) }),
    fileChanged(SESSION_A),
    scanComplete,
    sessionEntry({ type: "system", subtype: "init", uuid: entryIdN(1) }),
  ]);
  assert.equal(state.anomaly?.kind, "classification");
  assert.ok(state.anomaly?.detail.includes("system/init"));
});

test("a stream skipping an id is a head-mismatch anomaly naming it", () => {
  const state = run([
    assistantQuery(2),
    assistantQuery(3),
    fileChanged(SESSION_A),
    scanComplete,
    assistantEntryEvent(3),
  ]);
  assert.equal(state.anomaly?.kind, "head-mismatch");
  assert.ok(state.anomaly?.detail.includes(entryIdN(2)));
  assert.deepEqual(fileA(state).merge.nodes, {});
});

test("the query stream skipping a result whose twin is only possible is no anomaly; an expected one is", () => {
  const resultEntry = (toolDenialKind: string): AgentEvent =>
    sessionEntry({
      type: "user",
      uuid: entryIdN(3),
      toolDenialKind,
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1" }],
      },
    });
  const skippingQuery = (result: AgentEvent): AgentState =>
    run([
      assistantQuery(2),
      assistantQuery(4),
      fileChanged(SESSION_A),
      scanComplete,
      assistantEntryEvent(2),
      result,
      assistantEntryEvent(4),
    ]);
  const tolerated = skippingQuery(resultEntry("interrupted"));
  assert.equal(tolerated.anomaly, undefined);
  assert.deepEqual(fileA(tolerated).skipTolerated, []);
  assert.deepEqual(fileA(tolerated).merge.nodes, {});
  const expected = skippingQuery(resultEntry("user-rejected"));
  assert.equal(expected.anomaly?.kind, "head-mismatch");
  assert.ok(expected.anomaly?.detail.includes(entryIdN(3)));
});

test("system/informational, model_fallback and refusals: frame and entry with one uuid resolve once, in either order", () => {
  const twins = (subtype: string): AgentEvent[] => [
    sdkFrameEvent("system", { subtype, uuid: entryIdN(3) }),
    sessionEntry({ type: "system", subtype, uuid: entryIdN(3) }),
  ];
  for (const pair of [
    "informational",
    "model_fallback",
    "model_refusal_fallback",
    "model_refusal_no_fallback",
  ].flatMap((subtype) => [twins(subtype), twins(subtype).reverse()])) {
    const first = run([fileChanged(SESSION_A), scanComplete, pair[0]!]);
    assert.deepEqual(fileA(first).resolvedNodes, []);
    const both = nextAgentState(first, pair[1]!);
    assert.equal(both.anomaly, undefined);
    assert.deepEqual(
      fileA(both).resolvedNodes.map((node) => node.id),
      [entryIdN(3)],
    );
    assert.deepEqual(fileA(both).skipTolerated, []);
  }
});

test("a refusal frame holds settling until its entry: its twin is expected", () => {
  const frameOnly = run([
    fileChanged(SESSION_A),
    scanComplete,
    sdkFrameEvent("system", {
      subtype: "model_refusal_no_fallback",
      uuid: entryIdN(3),
    }),
  ]);
  assert.equal(settled(frameOnly), false);
});

test("system/informational frame with no entry: settled while it pends; the next entry resolves it without anomaly", () => {
  const frameOnly = run([
    fileChanged(SESSION_A),
    scanComplete,
    sdkFrameEvent("system", { subtype: "informational", uuid: entryIdN(3) }),
    sdkFrameEvent("result", {}, entryIdN(5)),
  ]);
  assert.deepEqual(pendingIds(fileA(frameOnly).merge, "query"), [
    entryIdN(3),
    entryIdN(5),
  ]);
  assert.equal(settled(frameOnly), true);
  const nextTurn = run([assistantQuery(4), assistantEntryEvent(4)], frameOnly);
  assert.equal(nextTurn.anomaly, undefined);
  assert.deepEqual(fileA(nextTurn).merge.nodes, {});
  assert.deepEqual(fileA(nextTurn).skipTolerated, []);
});

test("resolved lists what the step resolved and is empty on the next state", () => {
  const pendingOnSession = run([
    assistantQuery(2),
    fileChanged(SESSION_A),
    scanComplete,
  ]);
  assert.deepEqual(fileA(pendingOnSession).resolvedNodes, [
    { id: entryIdN(900), seenOn: ["session"], excludedFrom: ["query"] },
  ]);
  const entryResolves = nextAgentState(
    pendingOnSession,
    assistantEntryEvent(2),
  );
  assert.deepEqual(fileA(entryResolves).resolvedNodes, [
    { id: entryIdN(2), seenOn: ["query", "session"], excludedFrom: [] },
  ]);
  const sessionOnly = nextAgentState(entryResolves, promptEntry(3));
  assert.deepEqual(fileA(sessionOnly).resolvedNodes, [
    { id: entryIdN(3), seenOn: ["session"], excludedFrom: ["query"] },
  ]);
  const stamped = nextAgentState(
    sessionOnly,
    sdkFrameEvent("result", {}, entryIdN(4)),
  );
  assert.deepEqual(fileA(stamped).resolvedNodes, [
    { id: entryIdN(4), seenOn: ["query"], excludedFrom: ["session"] },
  ]);
});

test("resolved accumulates every resolution of one step, in resolution order", () => {
  // The session stream skipping 2 resolves 2 and 3 together (head-mismatch).
  const state = run([
    assistantQuery(2),
    assistantQuery(3),
    fileChanged(SESSION_A),
    scanComplete,
    assistantEntryEvent(3),
  ]);
  assert.deepEqual(
    fileA(state).resolvedNodes.map((node) => node.id),
    [entryIdN(2), entryIdN(3)],
  );
});

test("trackerAnomaly is the daemon's report, not an anomaly of this fold: it only observes its node on its stream", () => {
  const anomaly = { kind: "malformed-line", detail: "bytes 10-20" } as const;
  const state = run([
    ...withQuerySession,
    assistantQuery(2),
    trackerAnomaly(8, "query", anomaly),
  ]);
  assert.equal(state.anomaly, undefined);
  assert.deepEqual(pendingIds(fileA(state).merge, "query"), [
    entryIdN(2),
    entryIdN(8),
  ]);
  const onSession = nextAgentState(
    state,
    trackerAnomaly(9, "session", anomaly),
  );
  assert.equal(onSession.anomaly, undefined);
  assert.deepEqual(resolvedIds(onSession), [entryIdN(9)]);
});

test("trackerAnomaly on a stream with no session sets no anomaly: the hub must not report its own report", () => {
  const state = nextAgentState(
    initialAgentState(),
    trackerAnomaly(8, "query", { kind: "malformed-line", detail: "bytes 1-2" }),
  );
  assert.equal(state.anomaly, undefined);
});

test("sessionAppended ids are query action items resolved by their entries", () => {
  const appended = run([
    init({ uuid: entryIdN(1) }),
    fileChanged(SESSION_A),
    scanComplete,
    {
      kind: "sessionAppended",
      message: userMessage({ uuid: entryIdN(6), session_id: SESSION_A }),
    },
    {
      kind: "sessionAppended",
      message: sdkMessage("system", {
        subtype: "compact_boundary",
        uuid: entryIdN(7),
        compact_metadata: { trigger: "manual", pre_tokens: 100 },
      }),
    },
  ]);
  assert.deepEqual(pendingIds(fileA(appended).merge, "query"), [
    entryIdN(6),
    entryIdN(7),
  ]);
  assert.equal(settled(appended), false);
  const drained = run(
    [assistantEntryEvent(6), assistantEntryEvent(7)],
    appended,
  );
  assert.equal(settled(drained), true);
  assert.equal(drained.anomaly, undefined);
});

test("sessionFileChanged to another id drops the old file and adopts the announced one", () => {
  const state = run([
    fileChanged(SESSION_A),
    scanComplete,
    assistantQuery(2),
    queryChanged(SESSION_B),
    sdkFrameEvent("assistant", { uuid: entryIdN(3), session_id: SESSION_B }),
    fileChanged(SESSION_B),
  ]);
  assert.equal(state.fileSessionId, SESSION_B);
  assert.deepEqual(Object.keys(state.sessions), [SESSION_B]);
  assert.deepEqual(pendingIds(state.sessions[SESSION_B]!.merge, "query"), [
    entryIdN(3),
  ]);
});

test("a rescan (sessionFileChanged to the same id) rebuilds from the query side's pending observations; its own node resolves alone", () => {
  const before = run([
    assistantQuery(2),
    init({ uuid: entryIdN(1) }),
    fileChanged(SESSION_A),
    scanComplete,
    promptEntry(3),
  ]);
  assert.notEqual(fileA(before).treeLeaf, null);
  const rescanned = nextAgentState(before, rescan(9));
  assert.deepEqual(resolvedIds(rescanned), [entryIdN(9)]);
  assert.equal(rescanned.anomaly, undefined);
  const rebuilt = fileA(rescanned);
  assert.deepEqual(pendingIds(rebuilt.merge, "query"), [
    entryIdN(2),
    entryIdN(1),
  ]);
  assert.deepEqual(rebuilt.merge.nodes[entryIdN(1)]?.excludedFrom, ["session"]);
  assert.deepEqual(rebuilt.merge.nodes[entryIdN(2)]?.excludedFrom, []);
  assert.equal(rebuilt.pendingLeaf, entryIdN(2));
  assert.equal(rebuilt.lastUsage?.input_tokens, 5);
  assert.equal(rebuilt.treeLeaf, null);
  assert.equal(rebuilt.scanExcluded, true);
});

test("scanComplete ends the scan exclusion without a query-reported id", () => {
  const state = run([
    fileChanged(SESSION_A),
    scanComplete,
    assistantEntryEvent(2),
  ]);
  assert.equal(fileA(state).scanExcluded, false);
  assert.deepEqual(pendingIds(fileA(state).merge, "session"), [entryIdN(2)]);
});

// --- every kind through observeEvent -----------------------------------------
// One well-formed event per kind (a new kind fails to compile until it is
// added), folded from a state where SESSION_A is announced, followed and
// scanned with prompt 1 queued; each must be observed under its `eventNodeId`
// on its `eventStream` in every `observedSessions` session, without a
// fold-detected anomaly.

test("every event kind is observed under eventNodeId on eventStream in every observedSessions session", () => {
  const baseState = run([...withQuerySession, queued(1)]);
  const fixtures: Record<AgentEvent["kind"], AgentEvent> = {
    userMessageQueued: queued(2),
    userMessageDequeued: dequeued("turn", [1]),
    compactSent: {
      kind: "compactSent",
      nodeId: stamp(),
      message: userMessage(),
    },
    interruptSent: { kind: "interruptSent", nodeId: stamp() },
    controlApplied: {
      kind: "controlApplied",
      nodeId: stamp(),
      request: { type: "reload-plugins" },
    },
    contextChanged: {
      kind: "contextChanged",
      nodeId: stamp(),
      boundary: entryIdN(5),
      leaf: null,
    },
    sdkFrame: assistantQuery(3),
    sessionEntry: assistantEntryEvent(4),
    querySessionChanged: queryChanged(SESSION_B),
    sessionFileChanged: rescan(9),
    scanComplete: { kind: "scanComplete", nodeId: stamp() },
    sessionAppended: {
      kind: "sessionAppended",
      message: userMessage({ uuid: entryIdN(6), session_id: SESSION_A }),
    },
    unknownSdkFrame: {
      kind: "unknownSdkFrame",
      nodeId: stamp(),
      frame: { type: "frame_of_the_future" },
    },
    trackerAnomaly: trackerAnomaly(7, "session", {
      kind: "malformed-line",
      detail: "bytes 1-2",
    }),
    permissionRequested: {
      kind: "permissionRequested",
      nodeId: stamp(),
      request: {
        toolUseId: "toolu_1",
        toolName: "Bash",
        input: { command: "ls" },
        arrivedAt: 0,
        suggestions: [],
      },
    },
    permissionResolved: {
      kind: "permissionResolved",
      nodeId: stamp(),
      toolUseId: "toolu_1",
      toolName: "Bash",
      resolution: { behavior: "cancelled" },
    },
    shutdown: { kind: "shutdown", nodeId: stamp(), reason: "test" },
  };
  for (const [kind, event] of Object.entries(fixtures)) {
    assert.equal(event.kind, kind);
    const state = nextAgentState(baseState, event);
    assert.equal(state.anomaly, undefined, `${kind}: ${state.anomaly?.detail}`);
    const sessionIds = observedSessions(baseState, event);
    assert.notEqual(sessionIds.length, 0, kind);
    for (const sessionId of sessionIds) {
      const session = state.sessions[sessionId]!;
      const seenOn =
        session.merge.nodes[eventNodeId(event)]?.seenOn ??
        session.resolvedNodes.find((node) => node.id === eventNodeId(event))
          ?.seenOn;
      assert.ok(
        seenOn?.includes(eventStream(event)),
        `${kind} on ${sessionId}: seen on ${seenOn?.join(",") ?? "nothing"}`,
      );
    }
  }
});
