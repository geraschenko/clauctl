import { sessionIdN } from "../id-fixtures.ts";
import { UUID_PATTERN, newEntryId, sessionStartNodeId } from "../ids.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { after, test, type TestContext } from "node:test";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  initialAgentState,
  SETTLE_TIMEOUT_MS,
  settled,
} from "../agent-state/index.ts";
import type { AgentState, AgentEvent } from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import { AnomalyRecorder } from "./anomaly-bundle.ts";
import { EventHub, type EventHubOptions } from "./event-hub.ts";
import { SessionTracker } from "./session-tracker.ts";
import { tempDir } from "../../test-support/temp-dir.ts";
import { assistantEntry, userEntry } from "../session/entry-fixtures.ts";

/** Bundle directory for hubs whose tests never raise an anomaly. */
const sharedBundleDir = tempDir("hub", { after });

/** The daemon's chosen session id, seeded as `querySessionId`. */
const SESSION_ID = sessionIdN(1);

function userMessage(overrides: Partial<SDKUserMessage> = {}): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: "hello" },
    parent_tool_use_id: null,
    ...overrides,
  };
}

let apiResponseCount = 0;

/** A query message on SESSION; each assistant frame is a top-level
 *  response of its own (its own `message.id`). */
function ownResponseSdkMessage(
  type: "assistant" | "result",
  fields: Record<string, unknown> = {},
): SDKMessage {
  return {
    type,
    session_id: SESSION_ID,
    // The state fold reads message.usage off every assistant message; the
    // queue model reads message.id and parent_tool_use_id.
    ...(type === "assistant" && {
      message: {
        id: `msg_${++apiResponseCount}`,
        content: [],
        usage: { input_tokens: 5, output_tokens: 7 },
      },
      parent_tool_use_id: null,
    }),
    // The state fold reads the running totals off every result.
    ...(type === "result" && { total_cost_usd: 0, modelUsage: {} }),
    ...fields,
  } as unknown as SDKMessage;
}

function hub(options: Partial<EventHubOptions> = {}): EventHub {
  return new EventHub({
    seed: { ...initialAgentState(), cwd: "/work", querySessionId: SESSION_ID },
    deliver: () => {},
    tracker: () => undefined,
    log: () => {},
    anomalies: new AnomalyRecorder(sharedBundleDir),
    ...options,
  });
}

test("seeded cwd and querySessionId are visible before any event; the seeded session is announced at construction", () => {
  const seeded = hub();
  assert.equal(seeded.agentState.cwd, "/work");
  assert.equal(seeded.agentState.querySessionId, SESSION_ID);
  assert.equal(seeded.agentState.activity, "idle");
  assert.deepEqual(
    seeded.agentState.sessions[SESSION_ID]?.merge.nodes[
      sessionStartNodeId(SESSION_ID)
    ]?.seenOn,
    ["query"],
  );
});

test("a new session id on the query stream is announced before its first message reaches the sinks", () => {
  const eventHub = hub();
  const otherSessionId = sessionIdN(2);
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.observeSdkFrame(
    ownResponseSdkMessage("result", { session_id: otherSessionId }),
  );
  eventHub.observeSdkFrame(
    ownResponseSdkMessage("result", { session_id: otherSessionId }),
  );
  assert.deepEqual(
    lines.map((event) =>
      event.kind === "querySessionChanged"
        ? `${event.kind}:${event.sessionId}`
        : event.kind,
    ),
    [`querySessionChanged:${otherSessionId}`, "sdkFrame", "sdkFrame"],
  );
  assert.equal(eventHub.agentState.querySessionId, otherSessionId);
  assert.equal(eventHub.agentState.anomaly, undefined);
});

test("a non-quiescent seed is rejected loudly", () => {
  assert.throws(
    () =>
      hub({
        seed: { ...initialAgentState(), cwd: "/work", activity: "working" },
      }),
    /quiescent/,
  );
  assert.throws(
    () =>
      hub({
        seed: {
          ...initialAgentState(),
          cwd: "/work",
          queuedMessages: [{ entryId: newEntryId(), message: userMessage() }],
        },
      }),
    /quiescent/,
  );
});

test("a sink observes post-event state (fold before broadcast)", () => {
  const eventHub = hub();
  const sinkAgentStates: AgentState[] = [];
  eventHub.subscribe(() => sinkAgentStates.push(eventHub.agentState));
  eventHub.emit({ kind: "compactSent", message: userMessage() });
  assert.equal(sinkAgentStates.length, 1);
  assert.equal(sinkAgentStates[0]!.activity, "compacting");
});

test("deliverUserMessage calls deliver before its events reach sinks", () => {
  const order: string[] = [];
  const eventHub = hub({ deliver: () => order.push("deliver") });
  eventHub.subscribe(() => order.push("sink"));
  eventHub.deliverUserMessage(userMessage());
  // Idle accept: queued + immediate dequeue, both after the delivery.
  assert.deepEqual(order, ["deliver", "sink", "sink"]);
});

test("deliverUserMessage stamps a uuid, delivers the stamped message and accepts it", () => {
  const delivered: SDKUserMessage[] = [];
  const eventHub = hub({ deliver: (message) => delivered.push(message) });
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  const message = userMessage();
  const entryId = eventHub.deliverUserMessage(message);
  assert.match(entryId, UUID_PATTERN);
  assert.deepEqual(delivered, [{ ...message, uuid: entryId }]);
  assert.deepEqual(
    lines.map((event) => event.kind),
    ["userMessageQueued", "userMessageDequeued"],
  );
  assert.deepEqual(eventHub.agentState.queuedMessages, []);
  assert.equal(eventHub.agentState.activity, "pending");
});

test("deliverUserMessage while busy queues without dequeuing", () => {
  const eventHub = hub();
  eventHub.deliverUserMessage(userMessage());
  eventHub.observeSdkFrame(ownResponseSdkMessage("assistant"));
  assert.equal(eventHub.agentState.activity, "working");
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.deliverUserMessage(userMessage());
  assert.deepEqual(
    lines.map((event) => event.kind),
    ["userMessageQueued"],
  );
  assert.equal(eventHub.agentState.queuedMessages.length, 1);
});

test("observeSdkFrame emits the result first, then the turn it dequeues", () => {
  const eventHub = hub();
  eventHub.deliverUserMessage(userMessage());
  eventHub.observeSdkFrame(ownResponseSdkMessage("assistant"));
  eventHub.deliverUserMessage(userMessage()); // queued behind the running turn
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.observeSdkFrame(ownResponseSdkMessage("result"));
  assert.deepEqual(
    lines.map((event) => event.kind),
    ["sdkFrame", "userMessageDequeued"],
  );
});

test("observeSdkFrame emits a steer dequeue before the assistant frame that triggered it", () => {
  const eventHub = hub();
  eventHub.deliverUserMessage(userMessage());
  eventHub.observeSdkFrame(ownResponseSdkMessage("assistant"));
  eventHub.deliverUserMessage(userMessage()); // queued behind the running turn
  eventHub.observeSdkFrame(
    userMessage({
      session_id: SESSION_ID,
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
      },
    }),
  );
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.observeSdkFrame(ownResponseSdkMessage("assistant"));
  assert.deepEqual(
    lines.map((event) =>
      event.kind === "userMessageDequeued"
        ? `${event.kind}:${event.delivery}`
        : event.kind,
    ),
    ["userMessageDequeued:steer", "sdkFrame"],
  );
});

test("unsubscribe detaches the sink", () => {
  const eventHub = hub();
  const lines: AgentEvent[] = [];
  const unsubscribe = eventHub.subscribe((event) => lines.push(event));
  eventHub.emit({ kind: "interruptSent" });
  unsubscribe();
  eventHub.emit({ kind: "interruptSent" });
  assert.equal(lines.length, 1);
});

// --- step 4: dedup, settle waits, anomaly reporting -------------------------

const RANGE = { offset: 0, length: 0 };

/** A hub tracking SESSION through a direct-push tracker; `logEntry` pushes
 *  an entry through the tracker and emits what it returns, as
 *  TrackedSessionLog will. */
function trackedHub(t: TestContext): {
  eventHub: EventHub;
  logEntry: (entry: SessionEntry) => void;
  logged: string[];
  bundleDir: string;
} {
  const bundleDir = tempDir("hub", t);
  const logged: string[] = [];
  const tracker = new SessionTracker("/nonexistent/session.jsonl", (message) =>
    assert.fail(`unexpected onInvalid: ${message}`),
  );
  const eventHub = hub({
    tracker: () => tracker,
    log: (message) => logged.push(message),
    anomalies: new AnomalyRecorder(bundleDir),
  });
  eventHub.emit({ kind: "sessionFileChanged", sessionId: SESSION_ID });
  return {
    eventHub,
    logEntry: (entry) => {
      for (const event of tracker.push({ entry, range: RANGE })) {
        eventHub.emit(event);
      }
    },
    logged,
    bundleDir,
  };
}

test("dedup: a shared uuid the merge resolved is dropped silently on repeat", (t) => {
  const { eventHub, logEntry, logged } = trackedHub(t);
  const replyId = newEntryId();
  const message = ownResponseSdkMessage("assistant", {
    uuid: replyId,
    session_id: SESSION_ID,
    parent_tool_use_id: null,
  });
  eventHub.observeSdkFrame(message);
  logEntry(assistantEntry({ uuid: replyId, text: "reply" }));
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.observeSdkFrame(message);
  assert.deepEqual(lines, []);
  assert.equal(eventHub.agentState.anomaly, undefined);
  assert.deepEqual(logged, []);
});

test("dedup: a session-only uuid on the query stream is a classification anomaly, logged and bundled", async (t) => {
  const { eventHub, logEntry, logged, bundleDir } = trackedHub(t);
  const promptId = newEntryId();
  logEntry(userEntry({ uuid: promptId }));
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  eventHub.observeSdkFrame(
    userMessage({ uuid: promptId, session_id: SESSION_ID }),
  );
  const report = reportedAnomaly(lines);
  assert.equal(report.anomaly.kind, "classification");
  assert.match(report.anomaly.detail, /^classification: /);
  assert.match(report.anomaly.detail, new RegExp(promptId));
  // The report is not an anomaly of the hub's own fold.
  assert.equal(eventHub.agentState.anomaly, undefined);
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /^error: tracker anomaly classification: /);
  const bundles = readdirSync(bundleDir).filter((name) =>
    name.startsWith("anomaly-"),
  );
  assert.deepEqual(bundles, [basename(report.bundlePath)]);
  const bundle = JSON.parse(readFileSync(report.bundlePath, "utf8")) as {
    anomaly: { kind: string };
    recentEvents: { kind: string }[];
  };
  assert.equal(bundle.anomaly.kind, "classification");
  assert.deepEqual(
    bundle.recentEvents.map((event) => event.kind),
    ["querySessionChanged", "sessionFileChanged", "sessionEntry"],
  );
  await eventHub.whenSettled();
});

/** The one `trackerAnomaly` among `lines`. */
function reportedAnomaly(
  lines: readonly AgentEvent[],
): Extract<AgentEvent, { kind: "trackerAnomaly" }> {
  const reports = lines.filter((event) => event.kind === "trackerAnomaly");
  assert.equal(reports.length, 1, lines.map((event) => event.kind).join(","));
  return reports[0]!;
}

// Criterion 11: the anomaly is reported and the tracker settles afterwards.
test("merge-error: a query duplicate the dedup cannot see is reported; the log's entry still settles the tracker", async (t) => {
  const { eventHub, logEntry, logged } = trackedHub(t);
  const replyId = newEntryId();
  const message = ownResponseSdkMessage("assistant", {
    uuid: replyId,
    session_id: SESSION_ID,
    parent_tool_use_id: null,
  });
  eventHub.observeSdkFrame(message);
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  const before = eventHub.agentState;
  // Not in the index yet (the log lags), so the dedup site lets it through
  // and the merge rejects the repeat.
  eventHub.observeSdkFrame(message);
  // The fold-detected anomaly is reported as the event after its cause,
  // naming a bundle written from the state the failing fold started from.
  assert.deepEqual(
    lines.map((event) => event.kind),
    ["sdkFrame", "trackerAnomaly"],
  );
  const report = reportedAnomaly(lines);
  assert.equal(report.anomaly.kind, "merge-error");
  assert.match(report.anomaly.detail, new RegExp(replyId));
  const bundle = JSON.parse(readFileSync(report.bundlePath, "utf8")) as {
    sessionsBefore: unknown;
  };
  assert.deepEqual(
    bundle.sessionsBefore,
    JSON.parse(JSON.stringify(before.sessions)),
  );
  assert.equal(eventHub.agentState.anomaly, undefined);
  assert.equal(logged.length, 1);
  assert.equal(settled(eventHub.agentState), false);
  logEntry(assistantEntry({ uuid: replyId, text: "reply" }));
  await eventHub.whenSettled();
});

test("head-mismatch: an id the log skipped is reported when a later one resolves; the tracker settles", async (t) => {
  const { eventHub, logEntry, logged } = trackedHub(t);
  const skippedId = newEntryId();
  const replyId = newEntryId();
  for (const entryId of [skippedId, replyId]) {
    eventHub.observeSdkFrame(
      ownResponseSdkMessage("assistant", {
        uuid: entryId,
        session_id: SESSION_ID,
        parent_tool_use_id: null,
      }),
    );
  }
  assert.equal(settled(eventHub.agentState), false);
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  logEntry(assistantEntry({ uuid: replyId, text: "reply" }));
  const report = reportedAnomaly(lines);
  assert.equal(report.anomaly.kind, "head-mismatch");
  assert.match(report.anomaly.detail, new RegExp(skippedId));
  assert.equal(logged.length, 1);
  await eventHub.whenSettled();
});

test("whenSettled resolves once the log catches up with the query stream", async (t) => {
  const { eventHub, logEntry } = trackedHub(t);
  const replyId = newEntryId();
  eventHub.observeSdkFrame(
    ownResponseSdkMessage("assistant", {
      uuid: replyId,
      session_id: SESSION_ID,
      parent_tool_use_id: null,
    }),
  );
  let resolved = false;
  const wait = eventHub.whenSettled().then(() => {
    resolved = true;
  });
  eventHub.emit({ kind: "interruptSent" });
  assert.equal(resolved, false);
  logEntry(assistantEntry({ uuid: replyId, text: "reply" }));
  await wait;
  assert.equal(resolved, true);
  await eventHub.whenSettled();
  await eventHub.whenFileSettled(SESSION_ID);
});

test("whenSettled rejects after SETTLE_TIMEOUT_MS naming the pending uuids", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { eventHub } = trackedHub(t);
  const replyId = newEntryId();
  eventHub.observeSdkFrame(
    ownResponseSdkMessage("assistant", {
      uuid: replyId,
      session_id: SESSION_ID,
      parent_tool_use_id: null,
    }),
  );
  const wait = eventHub.whenSettled();
  t.mock.timers.tick(SETTLE_TIMEOUT_MS);
  await assert.rejects(wait, new RegExp(`pending on query: \\[${replyId}\\]`));
});

test("unknown-frame: every occurrence is passed on unread and reported; a class's repeats name its first bundle", (t) => {
  const { eventHub, bundleDir } = trackedHub(t);
  const lines: AgentEvent[] = [];
  eventHub.subscribe((event) => lines.push(event));
  const future = { type: "frame_of_the_future", text: "secret" };
  const futureUuid = "f37efad9-35e1-4bd2-ada6-6097898b148c";
  eventHub.observeUnknownSdkFrame(future);
  eventHub.observeUnknownSdkFrame(future);
  const futureSystem = {
    type: "system",
    subtype: "of_the_future",
    uuid: futureUuid,
  };
  eventHub.observeUnknownSdkFrame(futureSystem);

  assert.deepEqual(
    lines.map((event) => event.kind),
    [1, 2, 3].flatMap(() => ["unknownSdkFrame", "trackerAnomaly"]),
  );
  assert.deepEqual(
    lines.flatMap((event) =>
      event.kind === "unknownSdkFrame" ? [event.frame] : [],
    ),
    [future, future, futureSystem],
  );
  // The node is the frame's own uuid when it has one.
  const frameNodeIds = lines.flatMap((event) =>
    event.kind === "unknownSdkFrame" ? [event.nodeId] : [],
  );
  assert.equal(frameNodeIds[2], futureUuid);
  assert.notEqual(frameNodeIds[0], frameNodeIds[1]);
  const reports = lines.flatMap((event) =>
    event.kind === "trackerAnomaly" ? [event] : [],
  );
  assert.deepEqual(
    reports.map((report) => [report.stream, report.anomaly]),
    [
      ...[1, 2].map(() => [
        "query",
        {
          kind: "unknown-frame",
          detail:
            "unknown-frame: frame_of_the_future on query, uuid none, fields: type, text",
        },
      ]),
      [
        "query",
        {
          kind: "unknown-frame",
          detail: `unknown-frame: system/of_the_future on query, uuid ${futureUuid}, fields: type, subtype, uuid`,
        },
      ],
    ],
  );
  assert.equal(reports[1]!.bundlePath, reports[0]!.bundlePath);
  assert.notEqual(reports[2]!.bundlePath, reports[0]!.bundlePath);
  assert.equal(
    readdirSync(bundleDir).filter((name) => name.startsWith("anomaly-")).length,
    2,
  );
});
