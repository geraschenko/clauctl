/** `ResolutionBuffer` on prompts: dequeued runs and steers. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { entryIdN } from "../../id-fixtures.ts";
import { resolvedNodeEntry, resolvedNodeEvents } from "../resolved-node.ts";
import {
  announcedA,
  dequeueEvent,
  fileOpenA,
  init,
  promptEntryEvent,
  queueEvent,
  SESSION_ID_A,
  steerEntry,
  steerEntryEvent,
  stateAfter,
} from "../../agent-state/agent-event-fixtures.ts";
import {
  fileOpenedA,
  Harness,
  initResolvedA,
  subscriptionNode,
  queuedResolvedA,
} from "./harness.ts";

test("ResolutionBuffer: a dequeued run is recorded under its run key (the last uuid) and reported with its entry", () => {
  const harness = new Harness(announcedA, []);
  const dequeue = dequeueEvent("turn", [1, 2]);
  harness.deliver(
    ...fileOpenA,
    init,
    queueEvent(1, { text: "one" }),
    queueEvent(2, { text: "two" }),
    dequeue,
  );
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [dequeue]);
  const promptEntry = promptEntryEvent(2);
  harness.deliver(promptEntry);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    initResolvedA,
    queuedResolvedA(1, "one"),
    queuedResolvedA(2, "two"),
    subscriptionNode(SESSION_ID_A, entryIdN(2), dequeue, promptEntry),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a prompt whose entry arrived first pends until its dequeue, which resolves it in its own step", () => {
  const harness = new Harness(announcedA, []);
  const promptEntry = promptEntryEvent(1);
  harness.deliver(
    ...fileOpenA,
    init,
    queueEvent(1, { text: "one" }),
    promptEntry,
  );
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [promptEntry]);
  const beforeDequeue = [
    ...fileOpenedA,
    initResolvedA,
    queuedResolvedA(1, "one"),
  ];
  assert.deepEqual(harness.reportedNodes, beforeDequeue);
  const dequeue = dequeueEvent("turn", [1]);
  harness.deliver(dequeue);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...beforeDequeue,
    subscriptionNode(SESSION_ID_A, entryIdN(1), dequeue, promptEntry),
  ]);
  assert.deepEqual(harness.invalid, []);
});

/** The events a steer of prompt 1 is fed after: the file opened, `init`,
 *  the prompt queued. */
const eventsBeforeSteer = [...fileOpenA, init, queueEvent(1, { text: "one" })];
const nodesBeforeSteer = [
  ...fileOpenedA,
  initResolvedA,
  queuedResolvedA(1, "one"),
];

test("ResolutionBuffer: a steer's attachment is recorded under the steered prompt's node, which resolves holding the dequeue and the attachment", () => {
  const harness = new Harness(announcedA, []);
  const dequeue = dequeueEvent("steer", [1]);
  harness.deliver(...eventsBeforeSteer, dequeue);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [dequeue]);
  assert.deepEqual(harness.reportedNodes, nodesBeforeSteer);
  const attachment = steerEntryEvent(5, 1);
  harness.deliver(attachment);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(
    harness.reportedNodes.slice(0, nodesBeforeSteer.length + 1),
    [
      ...nodesBeforeSteer,
      subscriptionNode(SESSION_ID_A, entryIdN(1), dequeue, attachment),
    ],
  );
  assert.deepEqual(
    resolvedNodeEntry(harness.resolvedNode(entryIdN(1))),
    steerEntry(5, 1),
  );
});

test("ResolutionBuffer: a steer attachment's own node resolves with no events, right after the steered prompt's node", () => {
  const harness = new Harness(announcedA, []);
  const dequeue = dequeueEvent("steer", [1]);
  const attachment = steerEntryEvent(5, 1);
  harness.deliver(...eventsBeforeSteer, dequeue, attachment);
  assert.deepEqual(harness.reportedNodes, [
    ...nodesBeforeSteer,
    subscriptionNode(SESSION_ID_A, entryIdN(1), dequeue, attachment),
    subscriptionNode(SESSION_ID_A, entryIdN(5)),
  ]);
  assert.equal(resolvedNodeEntry(harness.resolvedNode(entryIdN(5))), undefined);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: each steer is recorded under its own uuid and retired by its attachment", () => {
  const harness = new Harness(announcedA, []);
  const dequeue1 = dequeueEvent("steer", [1]);
  const dequeue2 = dequeueEvent("steer", [2]);
  harness.deliver(
    ...eventsBeforeSteer,
    queueEvent(2, { text: "two" }),
    dequeue1,
    dequeue2,
  );
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    dequeue1,
    dequeue2,
  ]);
  const attachment = steerEntryEvent(5, 1);
  harness.deliver(attachment);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [dequeue2]);
  assert.deepEqual(resolvedNodeEvents(harness.resolvedNode(entryIdN(1))), [
    dequeue1,
    attachment,
  ]);
});

test("ResolutionBuffer: a steer's attachment ahead of its dequeue pends, unreported, until the dequeue resolves its node", () => {
  const harness = new Harness(announcedA, []);
  const attachment = steerEntryEvent(5, 1);
  harness.deliver(...eventsBeforeSteer, attachment);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [attachment]);
  assert.deepEqual(harness.reportedNodes, nodesBeforeSteer);
  const dequeue = dequeueEvent("steer", [1]);
  harness.deliver(dequeue);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(resolvedNodeEvents(harness.resolvedNode(entryIdN(1))), [
    dequeue,
    attachment,
  ]);
});

test("ResolutionBuffer: a dequeue of a prompt queued before the attach is recorded under its run key", () => {
  const seed = stateAfter(announcedA, [
    ...fileOpenA,
    init,
    queueEvent(1, { text: "one" }),
  ]);
  const harness = new Harness(seed, []);
  const dequeue = dequeueEvent("turn", [1]);
  harness.deliver(dequeue);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [dequeue]);
  assert.deepEqual(harness.reportedNodes, []);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a dequeue of a prompt no userMessageQueued announced is recorded and reported with its entry", () => {
  const harness = new Harness(announcedA, []);
  const dequeue = dequeueEvent("turn", [1]);
  harness.deliver(...fileOpenA, init, dequeue);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [dequeue]);
  const promptEntry = promptEntryEvent(1);
  harness.deliver(promptEntry);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    initResolvedA,
    subscriptionNode(SESSION_ID_A, entryIdN(1), dequeue, promptEntry),
  ]);
  assert.deepEqual(harness.invalid, []);
});
