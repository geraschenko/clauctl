/** `ResolutionBuffer` over a seed and its history entries: which entries
 *  are `history` nodes at construction, and how the nodes pending at the
 *  seed are reported. Each seed is built by folding the events that
 *  preceded the subscribe. */

import { sessionStartNodeId } from "../../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { entryIdN } from "../../id-fixtures.ts";
import {
  announcedA,
  assistantQuery,
  contextChanged,
  dequeueEvent,
  entryEvent,
  fileChanged,
  fileOpenA,
  init,
  queryChanged,
  queueEvent,
  rescan,
  SESSION_ID_A,
  SESSION_ID_B,
  stateAfter,
  steerEntry,
  steerEntryEvent,
  uuidlessEntryEvent,
} from "../../agent-state/agent-event-fixtures.ts";
import type { AgentEvent } from "../../protocol/index.ts";
import {
  Harness,
  historyNode,
  pendingAtSeedNode,
  subscriptionNode,
} from "./harness.ts";
import { assistantEntry } from "../../session/entry-fixtures.ts";

const entry1 = assistantEntry({ uuid: entryIdN(1), text: "t1" });
const entry2 = assistantEntry({
  uuid: entryIdN(2),
  text: "t2",
  parentUuid: entryIdN(1),
});
const entry3 = assistantEntry({
  uuid: entryIdN(3),
  text: "t3",
  parentUuid: entryIdN(2),
});
/** SESSION_ID_A's file open and entry 1 resolved with its echo. */
const eventsThroughEntry1 = [
  ...fileOpenA,
  entryEvent(entry1),
  assistantQuery(1),
];

test("ResolutionBuffer: with nothing pending at the seed, every history entry is a history node, in file order", () => {
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
    assistantQuery(2),
  ]);
  const harness = new Harness(seed, [entry1, entry2]);
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    historyNode(SESSION_ID_A, entry2),
  ]);
});

test("ResolutionBuffer: without a file session, no history entry is reported", () => {
  const harness = new Harness(announcedA, [entry1]);
  assert.deepEqual(harness.reportedNodes, []);
});

test("ResolutionBuffer: a history entry awaiting its echo at the seed is held, and reported as pendingAtSeed with the echo; an entry behind it follows with no event", () => {
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
    entryEvent(entry3, "none"),
  ]);
  const harness = new Harness(seed, [entry1, entry2, entry3]);
  assert.deepEqual(harness.reportedNodes, [historyNode(SESSION_ID_A, entry1)]);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  const query2 = assistantQuery(2);
  harness.deliver(query2);
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(2), entry2, query2),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(3), entry3),
  ]);
  assert.equal(harness.resolvedNode(entryIdN(2)).state, harness.state);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a contextChanged pending at the seed behind its boundary is reported as a pendingAtSeed node holding nothing", () => {
  // The contextChanged went out before the subscribe: the subscriber
  // never gets the event, only its node's resolution.
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
    contextChanged(2, 91),
  ]);
  const harness = new Harness(seed, [entry1, entry2]);
  const query2 = assistantQuery(2);
  harness.deliver(query2);
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(2), entry2, query2),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(91), undefined),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a steer attachment in the seed ahead of its dequeue is held under the steered prompt's node", () => {
  const seed = stateAfter(announcedA, [
    ...fileOpenA,
    init,
    queueEvent(1, { text: "one" }),
    steerEntryEvent(5, 1),
  ]);
  const attachment = steerEntry(5, 1);
  const harness = new Harness(seed, [attachment]);
  assert.deepEqual(harness.reportedNodes, []);
  const dequeue = dequeueEvent("steer", [1]);
  harness.deliver(dequeue);
  assert.deepEqual(harness.reportedNodes, [
    pendingAtSeedNode(SESSION_ID_A, entryIdN(1), attachment, dequeue),
    // The attachment's own node pended at the seed too.
    pendingAtSeedNode(SESSION_ID_A, entryIdN(5), undefined),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a same-file rescan drops the held history entries, which come again as events", () => {
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
  ]);
  const harness = new Harness(seed, [entry1, entry2]);
  const rescanA = rescan(SESSION_ID_A, 950);
  const rescanned1 = entryEvent(entry1);
  const rescanned2 = entryEvent(entry2);
  const rescanComplete: AgentEvent = {
    kind: "scanComplete",
    nodeId: entryIdN(951),
  };
  harness.deliver(rescanA, rescanned1, rescanned2, rescanComplete);
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    subscriptionNode(SESSION_ID_A, entryIdN(950), rescanA),
    subscriptionNode(SESSION_ID_A, entryIdN(1), rescanned1),
    // Still a node that pended at the seed: now holding its event, not
    // the history entry.
    pendingAtSeedNode(SESSION_ID_A, entryIdN(2), undefined, rescanned2),
    subscriptionNode(SESSION_ID_A, entryIdN(951), rescanComplete),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a uuid-less entry pending at the seed is not a history entry; its node is reported as pendingAtSeed holding nothing", () => {
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
    uuidlessEntryEvent(70),
  ]);
  const harness = new Harness(seed, [entry1, entry2]);
  const query2 = assistantQuery(2);
  harness.deliver(query2);
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(2), entry2, query2),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(70), undefined),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a held history entry is dropped with its session", () => {
  const seed = stateAfter(announcedA, [
    ...eventsThroughEntry1,
    entryEvent(entry2),
  ]);
  const harness = new Harness(seed, [entry1, entry2]);
  // The file moves to SESSION_ID_B, dropping SESSION_ID_A with entry 2 pending.
  harness.deliver(queryChanged(SESSION_ID_B), fileChanged(SESSION_ID_B));
  assert.ok(!(SESSION_ID_A in harness.state.sessions));
  assert.deepEqual(harness.reportedNodes, [
    historyNode(SESSION_ID_A, entry1),
    subscriptionNode(
      SESSION_ID_B,
      sessionStartNodeId(SESSION_ID_B),
      queryChanged(SESSION_ID_B),
      fileChanged(SESSION_ID_B),
    ),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: two history entries owned by one pending node are invalid; the node holds the later one", () => {
  // No seed observes this: the history contradicts the seed's merge.
  const seed = stateAfter(announcedA, [
    ...fileOpenA,
    init,
    queueEvent(1, { text: "one" }),
    steerEntryEvent(5, 1),
  ]);
  const harness = new Harness(seed, [steerEntry(5, 1), steerEntry(6, 1)]);
  assert.deepEqual(harness.invalid, [
    `${entryIdN(1)} owns two history entries: ${entryIdN(5)} and ${entryIdN(6)}`,
  ]);
  const dequeue = dequeueEvent("steer", [1]);
  harness.deliver(dequeue);
  assert.deepEqual(harness.reportedNodes, [
    pendingAtSeedNode(SESSION_ID_A, entryIdN(1), steerEntry(6, 1), dequeue),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(5), undefined),
  ]);
});
