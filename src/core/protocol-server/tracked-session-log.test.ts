import {
  newEntryId,
  newSessionId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import assert from "node:assert/strict";
import { appendFileSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState, settled } from "../agent-state/index.ts";
import type { TrackerAnomaly, AgentEvent } from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import { tempDir } from "../../test-support/temp-dir.ts";
import { AnomalyRecorder } from "./anomaly-bundle.ts";
import { EventHub } from "./event-hub.ts";
import { RwGate } from "./rw-gate.ts";
import { anchorChainStep, TrackedSessionLog } from "./tracked-session-log.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

function assistantMessage(entryId: EntryId, sessionId: SessionId): SDKMessage {
  return {
    type: "assistant",
    uuid: entryId,
    session_id: sessionId,
    parent_tool_use_id: null,
    message: {
      content: [],
      usage: { input_tokens: 1, output_tokens: 2 },
      model: "m",
    },
  } as unknown as SDKMessage;
}

const line = (entry: SessionEntry): string => `${JSON.stringify(entry)}\n`;

function anomalies(events: readonly AgentEvent[]): TrackerAnomaly[] {
  return events.flatMap((event) =>
    event.kind === "trackerAnomaly" ? [event.anomaly] : [],
  );
}

function harness(t: TestContext): {
  dir: string;
  eventHub: EventHub;
  trackedLog: TrackedSessionLog;
  /** The events received since the last drain. */
  drain: () => AgentEvent[];
  /** Resolves on the next event of this kind. */
  whenNext: (kind: AgentEvent["kind"]) => Promise<void>;
} {
  const dir = tempDir("tracked-log", t);
  const eventHub: EventHub = new EventHub({
    seed: initialAgentState(),
    deliver: () => {},
    tracker: () => trackedLog.tracker,
    log: () => {},
    anomalies: new AnomalyRecorder(dir),
  });
  const received: AgentEvent[] = [];
  eventHub.subscribe((event) => received.push(event));
  const trackedLog: TrackedSessionLog = new TrackedSessionLog({
    eventHub,
    gate: new RwGate(),
    sessionFilePath: (sessionId) => join(dir, `${sessionId}.jsonl`),
    onInvalid: (message) => assert.fail(`unexpected onInvalid: ${message}`),
    log: () => {},
  });
  return {
    dir,
    eventHub,
    trackedLog,
    drain: () => received.splice(0),
    whenNext: (kind) =>
      new Promise((resolve) => {
        const unsubscribe = eventHub.subscribe((event) => {
          if (event.kind === kind) {
            unsubscribe();
            resolve();
          }
        });
      }),
  };
}

// Startup then switch: the seed file is announced and scanned at start; a
// query message on another file switches the follower there once the old
// file is settled and quiet, under the gate, announcing and scanning it.
test("startup scan, then a switch to the query's file", async (t) => {
  const { dir, eventHub, trackedLog, drain, whenNext } = harness(t);
  const sessionIdA = newSessionId();
  const sessionIdB = newSessionId();
  const entryIdA = newEntryId();
  const entryIdB = newEntryId();
  writeFileSync(
    join(dir, `${sessionIdA}.jsonl`),
    line(assistantEntry({ uuid: entryIdA, text: "reply" })),
  );
  writeFileSync(
    join(dir, `${sessionIdB}.jsonl`),
    line(assistantEntry({ uuid: entryIdB, text: "reply" })),
  );
  try {
    trackedLog.start(sessionIdA);
    assert.deepEqual(
      drain().map((event) => event.kind),
      ["sessionFileChanged", "sessionEntry", "scanComplete"],
    );
    assert.equal(eventHub.agentState.fileSessionId, sessionIdA);
    assert.deepEqual(trackedLog.tracker?.leaf, { entryId: entryIdA });

    const scanned = whenNext("scanComplete");
    eventHub.observeSdkFrame(assistantMessage(entryIdB, sessionIdB));
    assert.equal(eventHub.agentState.querySessionId, sessionIdB);
    assert.equal(settled(eventHub.agentState), false);
    await scanned;
    assert.deepEqual(
      drain().map((event) => event.kind),
      [
        "querySessionChanged",
        "sdkFrame",
        "sessionFileChanged",
        "sessionEntry",
        "scanComplete",
      ],
    );
    assert.equal(eventHub.agentState.fileSessionId, sessionIdB);
    assert.equal(settled(eventHub.agentState), true);
    assert.equal(trackedLog.tracker?.index.has(entryIdB), true);
    await eventHub.whenSettled();
  } finally {
    trackedLog.close();
  }
});

// A follower failure (truncation) is reported and answered by a same-file
// rescan under the gate: announced again, scanned again. The query-pending
// id survives the rescan (spec, Anomalies: recovery keeps the query side)
// and settles when the rewritten file delivers it (criterion 11).
test("follower failure: anomaly, then a same-file rescan; the tracker settles on the rewritten file", async (t) => {
  const { dir, eventHub, trackedLog, drain, whenNext } = harness(t);
  const sessionIdA = newSessionId();
  const path = join(dir, `${sessionIdA}.jsonl`);
  const replyId = newEntryId();
  writeFileSync(path, line(assistantEntry({ text: "reply" })));
  try {
    trackedLog.start(sessionIdA);
    drain();
    eventHub.observeSdkFrame(assistantMessage(replyId, sessionIdA));
    assert.equal(settled(eventHub.agentState), false);
    const rescanned = whenNext("scanComplete");
    truncateSync(path, 0);
    await rescanned;
    const events = drain();
    assert.deepEqual(
      events.map((event) => event.kind),
      [
        "querySessionChanged",
        "sdkFrame",
        "trackerAnomaly",
        "sessionFileChanged",
        "scanComplete",
      ],
    );
    assert.equal(anomalies(events)[0]!.kind, "follower-failure");
    assert.equal(eventHub.agentState.fileSessionId, sessionIdA);
    assert.deepEqual(trackedLog.tracker?.entryIdsAfter(undefined), []);
    assert.equal(settled(eventHub.agentState), false);
    appendFileSync(
      path,
      line(assistantEntry({ uuid: replyId, text: "reply" })),
    );
    trackedLog.drain();
    assert.deepEqual(
      drain().map((event) => event.kind),
      ["sessionEntry"],
    );
    await eventHub.whenSettled();
  } finally {
    trackedLog.close();
  }
});

// The follower skips a line that does not parse and continues; the entries
// around it are tracked and the tracker settles (criterion 11).
test("malformed line: anomaly naming the byte range; the entries around it are tracked", async (t) => {
  const { dir, eventHub, trackedLog, drain } = harness(t);
  const sessionIdA = newSessionId();
  const path = join(dir, `${sessionIdA}.jsonl`);
  const [first, second] = [newEntryId(), newEntryId()];
  const firstLine = line(assistantEntry({ uuid: first, text: "reply" }));
  const garbage = "{not json\n";
  writeFileSync(
    path,
    `${firstLine}${garbage}${line(assistantEntry({ uuid: second, text: "reply", parentUuid: first }))}`,
  );
  try {
    trackedLog.start(sessionIdA);
    const events = drain();
    assert.deepEqual(
      events.map((event) => event.kind),
      [
        "sessionFileChanged",
        "sessionEntry",
        "trackerAnomaly",
        "sessionEntry",
        "scanComplete",
      ],
    );
    const [anomaly] = anomalies(events);
    assert.equal(anomaly!.kind, "malformed-line");
    assert.match(
      anomaly!.detail,
      new RegExp(`bytes ${firstLine.length}\\+${garbage.length}`),
    );
    assert.deepEqual(trackedLog.tracker?.entryIdsAfter(undefined), [
      first,
      second,
    ]);
    assert.deepEqual(trackedLog.tracker?.leaf, { entryId: second });
    await eventHub.whenSettled();
  } finally {
    trackedLog.close();
  }
});

// An entry written while a boundary awaits its anchor (its summary) is
// reported unless it continues the parent chain from the boundary; the
// anchor still completes the boundary when it arrives (criterion 11).
test("awaiting-anchor: an entry off the chain from the boundary is reported; the anchor completes it", async (t) => {
  const { dir, eventHub, trackedLog, drain } = harness(t);
  const sessionIdA = newSessionId();
  const path = join(dir, `${sessionIdA}.jsonl`);
  const [prompt, reply, boundary, stray, summary] = [
    newEntryId(),
    newEntryId(),
    newEntryId(),
    newEntryId(),
    newEntryId(),
  ];
  writeFileSync(
    path,
    [
      userEntry({ uuid: prompt }),
      assistantEntry({ uuid: reply, text: "reply", parentUuid: prompt }),
      boundaryEntry({
        uuid: boundary,
        preservedUuids: [prompt, reply],
        anchorUuid: summary,
        logicalParentUuid: reply,
      }),
    ]
      .map(line)
      .join(""),
  );
  try {
    trackedLog.start(sessionIdA);
    assert.deepEqual(anomalies(drain()), []);
    appendFileSync(path, line(userEntry({ uuid: stray, parentUuid: reply })));
    trackedLog.drain();
    const events = drain();
    assert.deepEqual(
      events.map((event) => event.kind),
      ["sessionEntry", "trackerAnomaly"],
    );
    const [anomaly] = anomalies(events);
    assert.equal(anomaly!.kind, "awaiting-anchor");
    assert.match(anomaly!.detail, new RegExp(boundary));
    appendFileSync(
      path,
      line(summaryEntry({ uuid: summary, parentUuid: boundary })),
    );
    trackedLog.drain();
    assert.deepEqual(
      drain().map((event) => event.kind),
      ["sessionEntry", "contextChanged"],
    );
    assert.deepEqual(
      eventHub.agentState.sessions[sessionIdA]?.awaitingAnchors,
      [],
    );
    await eventHub.whenSettled();
  } finally {
    trackedLog.close();
  }
});

// The entries an auto-compaction writes between the boundary and its
// anchor continue the parent chain from the boundary (order pinned by
// tests/sdk/auto-compact.test.ts), so they raise no anomaly.
test("awaiting-anchor: attachments chained from the boundary to its anchor raise no anomaly", async (t) => {
  const { dir, eventHub, trackedLog, drain } = harness(t);
  const sessionIdA = newSessionId();
  const path = join(dir, `${sessionIdA}.jsonl`);
  const [prompt, reply, boundary, instructions, sessionContext, date, summary] =
    Array.from({ length: 7 }, () => newEntryId());
  const attachmentEntry = (
    entryId: EntryId,
    attachmentType: string,
    parentId: EntryId,
  ): SessionEntry => ({
    uuid: entryId,
    parentUuid: parentId,
    type: "attachment",
    attachment: { type: attachmentType },
  });
  writeFileSync(
    path,
    [
      userEntry({ uuid: prompt }),
      assistantEntry({ uuid: reply, text: "reply", parentUuid: prompt }),
    ]
      .map(line)
      .join(""),
  );
  try {
    trackedLog.start(sessionIdA);
    drain();
    appendFileSync(
      path,
      [
        boundaryEntry({
          uuid: boundary,
          preservedUuids: [prompt, reply],
          anchorUuid: summary,
          logicalParentUuid: reply,
        }),
        attachmentEntry(instructions!, "instructions", boundary!),
        attachmentEntry(sessionContext!, "session_context", instructions!),
        attachmentEntry(date!, "date", sessionContext!),
        summaryEntry({ uuid: summary!, parentUuid: date! }),
      ]
        .map(line)
        .join(""),
    );
    trackedLog.drain();
    assert.deepEqual(anomalies(drain()), []);
    assert.deepEqual(
      eventHub.agentState.sessions[sessionIdA]?.awaitingAnchors,
      [],
    );
    await eventHub.whenSettled();
  } finally {
    trackedLog.close();
  }
});

test("anchorChainStep: a uuid-less entry leaves the tip; an anchor off the chain is reported; a second boundary moves the tip", () => {
  const [boundary, attachment, anchor, secondBoundary] = Array.from(
    { length: 4 },
    () => newEntryId(),
  );
  // A row without a uuid (a queue operation) is on no chain.
  assert.deepEqual(
    anchorChainStep(boundary, { type: "queue-operation" }, [boundary!]),
    { tip: boundary, anomalyDetail: undefined },
  );
  // The anchor completes the boundary, and must still continue the chain.
  const anchorStep = anchorChainStep(
    attachment,
    { uuid: anchor, parentUuid: boundary },
    [],
  );
  assert.equal(anchorStep.tip, undefined);
  assert.match(anchorStep.anomalyDetail ?? "", new RegExp(`anchor ${anchor}`));
  assert.deepEqual(
    anchorChainStep(attachment, { uuid: anchor, parentUuid: attachment }, []),
    { tip: undefined, anomalyDetail: undefined },
  );
  // A second awaiting boundary is reported and becomes the tip.
  const secondStep = anchorChainStep(
    boundary,
    { uuid: secondBoundary, parentUuid: null },
    [boundary!, secondBoundary!],
  );
  assert.equal(secondStep.tip, secondBoundary);
  assert.match(secondStep.anomalyDetail ?? "", /boundaries awaiting anchors/);
});
