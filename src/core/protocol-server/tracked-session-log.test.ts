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
import { assistantEntry, userEntry } from "../session/entry-fixtures.ts";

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

/** A boundary preserving `uuids` under `anchorUuid` (the summary that
 *  follows it in a CLI-written log). */
function boundaryEntry(
  entryId: EntryId,
  entryIds: EntryId[],
  anchorUuid: EntryId,
  logicalParentUuid: EntryId,
): SessionEntry {
  return {
    uuid: entryId,
    parentUuid: null,
    logicalParentUuid,
    type: "system",
    subtype: "compact_boundary",
    compactMetadata: {
      trigger: "manual",
      preservedMessages: { anchorUuid, uuids: entryIds, allUuids: entryIds },
    },
  };
}

function summaryEntry(
  entryId: EntryId,
  boundaryEntryId: EntryId,
): SessionEntry {
  return {
    uuid: entryId,
    parentUuid: boundaryEntryId,
    type: "user",
    message: { role: "user", content: "summary" },
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
  };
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
  const fileA = newSessionId();
  const fileB = newSessionId();
  const entryA = newEntryId();
  const entryB = newEntryId();
  writeFileSync(
    join(dir, `${fileA}.jsonl`),
    line(assistantEntry(entryA, "reply", null)),
  );
  writeFileSync(
    join(dir, `${fileB}.jsonl`),
    line(assistantEntry(entryB, "reply", null)),
  );
  try {
    trackedLog.start(fileA);
    assert.deepEqual(
      drain().map((event) => event.kind),
      ["sessionFileChanged", "sessionEntry", "scanComplete"],
    );
    assert.equal(eventHub.agentState.fileSessionId, fileA);
    assert.deepEqual(trackedLog.tracker?.leaf, { entryId: entryA });

    const scanned = whenNext("scanComplete");
    eventHub.observeSdkFrame(assistantMessage(entryB, fileB));
    assert.equal(eventHub.agentState.querySessionId, fileB);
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
    assert.equal(eventHub.agentState.fileSessionId, fileB);
    assert.equal(settled(eventHub.agentState), true);
    assert.equal(trackedLog.tracker?.index.has(entryB), true);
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
  const fileA = newSessionId();
  const path = join(dir, `${fileA}.jsonl`);
  const reply = newEntryId();
  writeFileSync(path, line(assistantEntry(newEntryId(), "reply", null)));
  try {
    trackedLog.start(fileA);
    drain();
    eventHub.observeSdkFrame(assistantMessage(reply, fileA));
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
    assert.equal(eventHub.agentState.fileSessionId, fileA);
    assert.deepEqual(trackedLog.tracker?.entryIdsAfter(undefined), []);
    assert.equal(settled(eventHub.agentState), false);
    appendFileSync(path, line(assistantEntry(reply, "reply", null)));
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
  const fileA = newSessionId();
  const path = join(dir, `${fileA}.jsonl`);
  const [first, second] = [newEntryId(), newEntryId()];
  const firstLine = line(assistantEntry(first, "reply", null));
  const garbage = "{not json\n";
  writeFileSync(
    path,
    `${firstLine}${garbage}${line(assistantEntry(second, "reply", first))}`,
  );
  try {
    trackedLog.start(fileA);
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
  const fileA = newSessionId();
  const path = join(dir, `${fileA}.jsonl`);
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
      userEntry(prompt, "hi", null),
      assistantEntry(reply, "reply", prompt),
      boundaryEntry(boundary, [prompt, reply], summary, reply),
    ]
      .map(line)
      .join(""),
  );
  try {
    trackedLog.start(fileA);
    assert.deepEqual(anomalies(drain()), []);
    appendFileSync(path, line(userEntry(stray, "hi", reply)));
    trackedLog.drain();
    const events = drain();
    assert.deepEqual(
      events.map((event) => event.kind),
      ["sessionEntry", "trackerAnomaly"],
    );
    const [anomaly] = anomalies(events);
    assert.equal(anomaly!.kind, "awaiting-anchor");
    assert.match(anomaly!.detail, new RegExp(boundary));
    appendFileSync(path, line(summaryEntry(summary, boundary)));
    trackedLog.drain();
    assert.deepEqual(
      drain().map((event) => event.kind),
      ["sessionEntry", "contextChanged"],
    );
    assert.deepEqual(eventHub.agentState.sessions[fileA]?.awaitingAnchors, []);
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
  const fileA = newSessionId();
  const path = join(dir, `${fileA}.jsonl`);
  const [prompt, reply, boundary, instructions, sessionContext, date, summary] =
    Array.from({ length: 7 }, () => newEntryId());
  const attachmentEntry = (
    entryId: EntryId,
    attachmentType: string,
    parent: EntryId,
  ): SessionEntry => ({
    uuid: entryId,
    parentUuid: parent,
    type: "attachment",
    attachment: { type: attachmentType },
  });
  writeFileSync(
    path,
    [userEntry(prompt, "hi", null), assistantEntry(reply, "reply", prompt)]
      .map(line)
      .join(""),
  );
  try {
    trackedLog.start(fileA);
    drain();
    appendFileSync(
      path,
      [
        boundaryEntry(boundary, [prompt, reply], summary, reply),
        attachmentEntry(instructions!, "instructions", boundary!),
        attachmentEntry(sessionContext!, "session_context", instructions!),
        attachmentEntry(date!, "date", sessionContext!),
        summaryEntry(summary!, date!),
      ]
        .map(line)
        .join(""),
    );
    trackedLog.drain();
    assert.deepEqual(anomalies(drain()), []);
    assert.deepEqual(eventHub.agentState.sessions[fileA]?.awaitingAnchors, []);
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
