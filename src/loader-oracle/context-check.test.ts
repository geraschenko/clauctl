/**
 * Success criterion 1 of docs/specs/context-tree.md: contextAt ≡
 * loadedContext at every settled prefix, as a property test over the
 * spec's fixtures, plus the enumerated divergences on corrupt files.
 */

import { newEntryId, newSessionId } from "../core/ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesById, type SessionEntry } from "../core/session/file.ts";
import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
import { contextAtMismatches, leafContextMismatch } from "./context-check.ts";
import { loadedContext } from "./loaded-context.ts";
import {
  assistantEntry,
  boundaryEntry,
  callEntry,
  resultEntry,
  skillTailFixture,
  summaryEntry,
  systemEntry,
  thinkingEntry,
  userEntry,
} from "../core/session/entry-fixtures.ts";

function assertContextAtMatchesLoader(entries: SessionEntry[]): void {
  const { checked, mismatches } = contextAtMismatches(entries);
  assert.ok(checked > 0);
  assert.deepEqual(mismatches, []);
  assert.equal(leafContextMismatch(entries), undefined);
}

/** Two turns, an up_to compaction of [3,4] with summary S, two more turns,
 *  a second compaction of [5,6] with S2, a final turn. */
function stackedCompactionsFixture(): SessionEntry[] {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const s1EntryId = newEntryId();
  const b1 = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid, e4.uuid],
    anchorUuid: s1EntryId,
    logicalParentUuid: e4.uuid,
  });
  const s1 = summaryEntry({ parentUuid: b1.uuid, sessionId, uuid: s1EntryId });
  const e5 = userEntry({ parentUuid: e4.uuid, sessionId });
  const e6 = assistantEntry({ parentUuid: e5.uuid, sessionId });
  const s2EntryId = newEntryId();
  const b2 = boundaryEntry({
    sessionId,
    preservedUuids: [e5.uuid, e6.uuid],
    anchorUuid: s2EntryId,
    logicalParentUuid: e6.uuid,
  });
  const s2 = summaryEntry({ parentUuid: b2.uuid, sessionId, uuid: s2EntryId });
  const e7 = userEntry({ parentUuid: e6.uuid, sessionId });
  return [e1, e2, e3, e4, b1, s1, e5, e6, b2, s2, e7];
}

/** Four turns with a turn_duration entry, a no-summary rewind to 2 that
 *  keeps the system entry, a new turn on the rewound context, then a
 *  from-shape summary rewind to that turn. */
function rewindsFixture(): SessionEntry[] {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const d2 = systemEntry({ parentUuid: e2.uuid, sessionId });
  const e3 = userEntry({ parentUuid: d2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const firstBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid, d2.uuid],
    logicalParentUuid: e4.uuid,
  });
  const e5 = userEntry({ parentUuid: d2.uuid, sessionId });
  const e6 = assistantEntry({ parentUuid: e5.uuid, sessionId });
  const secondBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid, d2.uuid, e5.uuid, e6.uuid],
    logicalParentUuid: e6.uuid,
  });
  const summary = summaryEntry({ parentUuid: secondBoundary.uuid, sessionId });
  const e7 = userEntry({ parentUuid: summary.uuid, sessionId });
  return [
    e1,
    e2,
    d2,
    e3,
    e4,
    firstBoundary,
    e5,
    e6,
    secondBoundary,
    summary,
    e7,
  ];
}

/** The readonly-fold parallel turn (docs/specs/session-tree.md): thinking
 *  → callA; callB chains off callA; resultB is written first, resultA
 *  last; the continuation parents on resultA. Then a killed turn (a call
 *  with no result, the next prompt parented on it), a thinking-only turn
 *  the next prompt parents on, and a half-answered parallel turn (one of
 *  two calls got its result; the loader keeps both). */
function toolTurnsFixture(): SessionEntry[] {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_parallel",
  });
  const callA = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: "msg_parallel",
    callId: "toolu_A",
    timestamp: "T2",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: "msg_parallel",
    callId: "toolu_B",
    timestamp: "T3",
  });
  const resultB = resultEntry(callB, { sessionId, timestamp: "T4" });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T5" });
  const u2 = userEntry({ parentUuid: resultA.uuid, sessionId });
  const killed = callEntry({
    parentUuid: u2.uuid,
    sessionId,
    apiMessageId: "msg_killed",
    callId: "toolu_K",
    timestamp: "T6",
  });
  const u3 = userEntry({ parentUuid: killed.uuid, sessionId });
  const thinkingOnly = thinkingEntry({
    parentUuid: u3.uuid,
    sessionId,
    apiMessageId: "msg_thinking",
  });
  const u4 = userEntry({ parentUuid: thinkingOnly.uuid, sessionId });
  const a4 = assistantEntry({ parentUuid: u4.uuid, sessionId });
  const u5 = userEntry({ parentUuid: a4.uuid, sessionId });
  const halfC = callEntry({
    parentUuid: u5.uuid,
    sessionId,
    apiMessageId: "msg_half",
    callId: "toolu_C",
    timestamp: "T7",
  });
  const halfD = callEntry({
    parentUuid: halfC.uuid,
    sessionId,
    apiMessageId: "msg_half",
    callId: "toolu_D",
    timestamp: "T8",
  });
  const halfResultC = resultEntry(halfC, { sessionId, timestamp: "T9" });
  const u6 = userEntry({ parentUuid: halfResultC.uuid, sessionId });
  return [
    u1,
    thinking,
    callA,
    callB,
    resultB,
    resultA,
    u2,
    killed,
    u3,
    thinkingOnly,
    u4,
    a4,
    u5,
    halfC,
    halfD,
    halfResultC,
    u6,
  ];
}

test("criterion 1: contextAt reproduces loadedContext at every settled prefix", () => {
  assertContextAtMatchesLoader(stackedCompactionsFixture());
  assertContextAtMatchesLoader(rewindsFixture());
  assertContextAtMatchesLoader(toolTurnsFixture());
  const skillTail = skillTailFixture();
  assertContextAtMatchesLoader([...skillTail.entries, skillTail.next]);
});

// The loader's leaf climb passes the tail row and stage 3 recovers it; the
// heal judgement looks past it (sdk test "heal: a file ending at a tail
// row…").
test("leaf: a file ending at a tail row after a half-answered group keeps the row and the unanswered call", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const callA = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_partial",
    callId: "toolu_A",
    timestamp: "T1",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: "msg_partial",
    callId: "toolu_B",
    timestamp: "T2",
  });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T3" });
  const tail = systemEntry({ parentUuid: resultA.uuid, sessionId });
  assert.equal(
    leafContextMismatch([u1, callA, callB, resultA, tail]),
    undefined,
  );
});

test("leaf: a thinking-only leaf ends the climb, so the tail row under it stays", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const tail = systemEntry({ parentUuid: a1.uuid, sessionId });
  const thinkingOnly = thinkingEntry({
    parentUuid: tail.uuid,
    sessionId,
    apiMessageId: "msg_thinking_only",
  });
  assert.equal(leafContextMismatch([u1, a1, tail, thinkingOnly]), undefined);
});

test("criterion 1: a system row after an interrupted group defers its judgement to the next turn opener", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const callA = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_partial",
    callId: "toolu_A",
    timestamp: "T1",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: "msg_partial",
    callId: "toolu_B",
    timestamp: "T2",
  });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T3" });
  const command = systemEntry({ parentUuid: resultA.uuid, sessionId });
  const interrupted = [u1, callA, callB, resultA, command];
  // At the file end the group is the last response: healed, so callB stays.
  assertContextAtMatchesLoader(interrupted);
  const byEntryId = entriesById(interrupted);
  assert.ok(
    !toContextTree(
      buildTree(interrupted, () => {}),
      byEntryId,
    ).excludedIds.has(callB.uuid),
  );
  // A later prompt makes callB dead.
  const continued = [
    ...interrupted,
    userEntry({ parentUuid: command.uuid, sessionId }),
  ];
  assertContextAtMatchesLoader(continued);
  assert.ok(
    toContextTree(
      buildTree(continued, () => {}),
      entriesById(continued),
    ).excludedIds.has(callB.uuid),
  );
});

test("criterion 1 divergences on corrupt files, enumerated", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });

  // A re-persisted copy of 2 with a different parent: buildTree is
  // first-wins, the loader last-wins (docs/specs/session-tree.md, Edge
  // cases).
  const rewrittenCopy: SessionEntry = { ...e2, parentUuid: null };
  const duplicated = [e1, e2, rewrittenCopy, e3];
  assert.deepEqual(
    toContextTree(
      buildTree(duplicated, () => {}),
      entriesById(duplicated),
    )
      .contextAt({ entryId: e3.uuid })
      .map((ref) => ref.entryId),
    [e1.uuid, e2.uuid, e3.uuid],
  );
  assert.deepEqual(
    loadedContext(duplicated, () => {}).map((ref) => ref.entryId),
    [e2.uuid, e3.uuid],
  );

  // An invalid boundary (unknown preserved uuid): buildTree skips the
  // relink, the loader degrades it to a wipe.
  const invalid = boundaryEntry({
    sessionId,
    preservedUuids: [newEntryId()],
    logicalParentUuid: e2.uuid,
  });
  const wiped = [e1, e2, invalid, e3];
  assert.deepEqual(
    toContextTree(
      buildTree(wiped, () => {}),
      entriesById(wiped),
    )
      .contextAt({ entryId: e3.uuid })
      .map((ref) => ref.entryId),
    [e1.uuid, e2.uuid, e3.uuid],
  );
  assert.deepEqual(
    loadedContext(wiped, () => {}).map((ref) => ref.entryId),
    [e3.uuid],
  );
});
