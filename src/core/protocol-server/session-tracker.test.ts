import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { initialAgentState } from "../agent-state/index.ts";
import type { AgentEvent } from "../protocol/index.ts";
import { SessionLogFollower } from "../session/entry-stream.ts";
import type { SessionEntry } from "../session/file.ts";
import { tempDir } from "../../test-support/temp-dir.ts";
import { AnomalyRecorder } from "./anomaly-bundle.ts";
import { EventHub } from "./event-hub.ts";
import { SessionTracker, type SessionTrackerEvent } from "./session-tracker.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

const line = (entry: SessionEntry): string => `${JSON.stringify(entry)}\n`;

function sessionEntries(
  events: readonly (AgentEvent | SessionTrackerEvent)[],
): Extract<AgentEvent, { kind: "sessionEntry" }>[] {
  return events.filter((event) => event.kind === "sessionEntry");
}

// The data path end to end (spec, Module layering): follower →
// SessionTracker.push → EventHub.emit → sinks, on a temp file. Every
// entry crosses complete with its class; the tracker keeps only the
// index and serves payloads by range.
test("tracer: follower → tracker → hub delivers complete entries with their class", (t) => {
  const dir = tempDir("tracer", t);
  const filePath = join(dir, "session.jsonl");
  const promptId = newEntryId();
  const replyId = newEntryId();
  // The reply carries the model and usage the hub's events report below.
  const replyEntry = assistantEntry({
    uuid: replyId,
    text: "reply",
    parentUuid: promptId,
    model: "m",
    usage: { input_tokens: 1, output_tokens: 2 },
  });
  writeFileSync(
    filePath,
    line(userEntry({ uuid: promptId })) + line(replyEntry),
  );

  const hub = new EventHub({
    seed: initialAgentState(),
    deliver: () => {},
    tracker: () => tracker,
    log: () => {},
    anomalies: new AnomalyRecorder(dir),
  });
  const received: AgentEvent[] = [];
  hub.subscribe((event) => received.push(event));
  const tracker = new SessionTracker(filePath, () => {});
  const follower = new SessionLogFollower(
    filePath,
    (parsed) => {
      for (const event of tracker.push(parsed)) {
        hub.emit(event);
      }
    },
    (line) => assert.fail(`malformed line ${line.lineNumber}: ${line.reason}`),
    (error) => assert.fail(`follower failed: ${error}`),
  );
  follower.start();
  try {
    const [promptEvent, replyEvent] = sessionEntries(received);
    assert.deepEqual(
      [promptEvent, replyEvent].map((event) => [
        event!.entry.uuid,
        event!.twinExpectation,
      ]),
      [
        [promptId, "none"],
        [replyId, "expected"],
      ],
    );
    assert.deepEqual(promptEvent!.entry, userEntry({ uuid: promptId }));
    assert.deepEqual(replyEvent!.entry, replyEntry);
    assert.deepEqual(
      [promptEvent, replyEvent].map((event) => [
        event!.leaf,
        event!.lastAssistant,
        event!.awaitingAnchors,
      ]),
      [
        [{ entryId: promptId }, undefined, []],
        [
          { entryId: replyId },
          {
            model: "m",
            usage: {
              input_tokens: 1,
              output_tokens: 2,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
            },
          },
          [],
        ],
      ],
    );
    assert.equal(tracker.residentEntries, 0);
    assert.deepEqual(
      [...tracker.index].map(([entryId, { twinExpectation }]) => [
        entryId,
        twinExpectation,
      ]),
      [
        [promptId, "none"],
        [replyId, "expected"],
      ],
    );

    // Live append: a new entry and a duplicate of an old one; the duplicate
    // is first-wins dropped at the tracker.
    const lateId = newEntryId();
    appendFileSync(
      filePath,
      line(userEntry({ uuid: lateId, text: "later" })) +
        line(userEntry({ uuid: promptId, text: "again" })),
    );
    follower.drain();
    assert.deepEqual(
      sessionEntries(received).map((event) => event.entry.uuid),
      [promptId, replyId, lateId],
    );
    assert.deepEqual(tracker.payloads([lateId, replyId]), [
      userEntry({ uuid: lateId, text: "later" }),
      replyEntry,
    ]);
  } finally {
    follower.close();
  }
});

const RANGE = { offset: 0, length: 0 };

function directTracker(): SessionTracker {
  return new SessionTracker("/nonexistent/session.jsonl", (message) =>
    assert.fail(`unexpected onInvalid: ${message}`),
  );
}

// An up_to compaction's boundary completes only when its summary anchors
// the block: the boundary's own push reports it awaiting; the summary's
// push emits the contextChanged with the post-push leaf (the last
// preserved relinked row), and nothing stays resident afterwards.
test("up_to boundary: contextChanged arrives with the anchoring summary", () => {
  const tracker = directTracker();
  const [promptId, replyId, boundaryId, summaryId] = [
    newEntryId(),
    newEntryId(),
    newEntryId(),
    newEntryId(),
  ] as const;
  tracker.push({
    entry: userEntry({ uuid: promptId }),
    range: RANGE,
  });
  tracker.push({
    entry: assistantEntry({
      uuid: replyId,
      text: "reply",
      parentUuid: promptId,
    }),
    range: RANGE,
  });
  const boundaryEvents = tracker.push({
    entry: boundaryEntry({
      uuid: boundaryId,
      preservedUuids: [promptId, replyId],
      anchorUuid: summaryId,
      logicalParentUuid: replyId,
    }),
    range: RANGE,
  });
  assert.deepEqual(
    boundaryEvents.map((event) => event.kind),
    ["sessionEntry"],
  );
  assert.deepEqual(sessionEntries(boundaryEvents)[0]!.awaitingAnchors, [
    boundaryId,
  ]);
  const summaryEvents = tracker.push({
    entry: summaryEntry({ uuid: summaryId, parentUuid: boundaryId }),
    range: RANGE,
  });
  const leaf = { entryId: replyId, viaBoundary: boundaryId };
  assert.deepEqual(
    summaryEvents.map((event) => [event.kind, event.leaf]),
    [
      ["sessionEntry", leaf],
      ["contextChanged", leaf],
    ],
  );
  assert.deepEqual(summaryEvents[1], {
    kind: "contextChanged",
    boundary: boundaryId,
    leaf,
  });
  assert.deepEqual(sessionEntries(summaryEvents)[0]!.awaitingAnchors, []);
  assert.equal(tracker.residentEntries, 0);
  assert.deepEqual(tracker.contextAt(leaf), [
    { entryId: summaryId },
    { entryId: promptId, viaBoundary: boundaryId },
    leaf,
  ]);
  assert.deepEqual(tracker.entryIdsAfter(replyId), [boundaryId, summaryId]);
  assert.deepEqual(tracker.entryIdsAfter(undefined), [
    promptId,
    replyId,
    boundaryId,
    summaryId,
  ]);
  assert.throws(
    () => tracker.entryIdsAfter(newEntryId()),
    /unknown entry uuid/,
  );
});

// A self-anchored boundary (bare wipe) completes on its own push.
test("self-anchored boundary: contextChanged on the boundary's own push", () => {
  const tracker = directTracker();
  const promptId = newEntryId();
  const boundaryId = newEntryId();
  tracker.push({
    entry: userEntry({ uuid: promptId }),
    range: RANGE,
  });
  const events = tracker.push({
    entry: boundaryEntry({
      uuid: boundaryId,
      preservedUuids: [],
      anchorUuid: boundaryId,
      logicalParentUuid: null,
    }),
    range: RANGE,
  });
  assert.deepEqual(
    events.map((event) => [event.kind, event.leaf]),
    [
      ["sessionEntry", null],
      ["contextChanged", null],
    ],
  );
  assert.equal(tracker.leaf, null);
});
