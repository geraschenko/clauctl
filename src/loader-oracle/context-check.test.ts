/**
 * Success criterion 1 of docs/specs/context-tree.md: contextAt ≡
 * loadedContext at every settled prefix, as a property test over the
 * spec's fixtures, plus the enumerated divergences on corrupt files.
 */

import assert from "node:assert/strict";
import { randomUUID, type UUID } from "node:crypto";
import { test } from "node:test";
import { entriesByUuid, type SessionEntry } from "../core/session/file.ts";
import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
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
} from "../core/tree/session-entry-fixtures.ts";
import { contextAtMismatches, leafContextMismatch } from "./context-check.ts";
import { loadedContext } from "./loaded-context.ts";

const uuid = (): UUID => randomUUID();

function assertContextAtMatchesLoader(entries: SessionEntry[]): void {
  const { checked, mismatches } = contextAtMismatches(entries);
  assert.ok(checked > 0);
  assert.deepEqual(mismatches, []);
  assert.equal(leafContextMismatch(entries), undefined);
}

/** Two turns, an up_to compaction of [3,4] with summary S, two more turns,
 *  a second compaction of [5,6] with S2, a final turn. */
function stackedCompactionsFixture(): SessionEntry[] {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const e3 = userEntry(e2.uuid, sid);
  const e4 = assistantEntry(e3.uuid, sid);
  const s1Uuid = uuid();
  const b1 = boundaryEntry({
    sessionId: sid,
    uuids: [e3.uuid, e4.uuid],
    anchor: s1Uuid,
    logicalParentUuid: e4.uuid,
  });
  const s1 = summaryEntry(b1.uuid, sid, s1Uuid);
  const e5 = userEntry(e4.uuid, sid);
  const e6 = assistantEntry(e5.uuid, sid);
  const s2Uuid = uuid();
  const b2 = boundaryEntry({
    sessionId: sid,
    uuids: [e5.uuid, e6.uuid],
    anchor: s2Uuid,
    logicalParentUuid: e6.uuid,
  });
  const s2 = summaryEntry(b2.uuid, sid, s2Uuid);
  const e7 = userEntry(e6.uuid, sid);
  return [e1, e2, e3, e4, b1, s1, e5, e6, b2, s2, e7];
}

/** Four turns with a turn_duration entry, a no-summary rewind to 2 that
 *  keeps the system entry, a new turn on the rewound context, then a
 *  from-shape summary rewind to that turn. */
function rewindsFixture(): SessionEntry[] {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const d2 = systemEntry(e2.uuid, sid);
  const e3 = userEntry(d2.uuid, sid);
  const e4 = assistantEntry(e3.uuid, sid);
  const x = boundaryEntry({
    sessionId: sid,
    uuids: [e1.uuid, e2.uuid, d2.uuid],
    anchor: "own",
    logicalParentUuid: e4.uuid,
  });
  const e5 = userEntry(d2.uuid, sid);
  const e6 = assistantEntry(e5.uuid, sid);
  const y = boundaryEntry({
    sessionId: sid,
    uuids: [e1.uuid, e2.uuid, d2.uuid, e5.uuid, e6.uuid],
    anchor: "own",
    logicalParentUuid: e6.uuid,
  });
  const t = summaryEntry(y.uuid, sid);
  const e7 = userEntry(t.uuid, sid);
  return [e1, e2, d2, e3, e4, x, e5, e6, y, t, e7];
}

/** The readonly-fold parallel turn (docs/specs/session-tree.md): thinking
 *  → callA; callB chains off callA; resultB is written first, resultA
 *  last; the continuation parents on resultA. Then a killed turn (a call
 *  with no result, the next prompt parented on it), a thinking-only turn
 *  the next prompt parents on, and a half-answered parallel turn (one of
 *  two calls got its result; the loader keeps both). */
function toolTurnsFixture(): SessionEntry[] {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const thinking = thinkingEntry(u1.uuid, sid, "msg_parallel");
  const callA = callEntry(thinking.uuid, sid, "msg_parallel", "toolu_A", "T2");
  const callB = callEntry(callA.uuid, sid, "msg_parallel", "toolu_B", "T3");
  const resultB = resultEntry(callB, sid, "T4");
  const resultA = resultEntry(callA, sid, "T5");
  const u2 = userEntry(resultA.uuid, sid);
  const killed = callEntry(u2.uuid, sid, "msg_killed", "toolu_K", "T6");
  const u3 = userEntry(killed.uuid, sid);
  const thinkingOnly = thinkingEntry(u3.uuid, sid, "msg_thinking");
  const u4 = userEntry(thinkingOnly.uuid, sid);
  const a4 = assistantEntry(u4.uuid, sid);
  const u5 = userEntry(a4.uuid, sid);
  const halfC = callEntry(u5.uuid, sid, "msg_half", "toolu_C", "T7");
  const halfD = callEntry(halfC.uuid, sid, "msg_half", "toolu_D", "T8");
  const halfResultC = resultEntry(halfC, sid, "T9");
  const u6 = userEntry(halfResultC.uuid, sid);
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
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const callA = callEntry(u1.uuid, sid, "msg_partial", "toolu_A", "T1");
  const callB = callEntry(callA.uuid, sid, "msg_partial", "toolu_B", "T2");
  const resultA = resultEntry(callA, sid, "T3");
  const tail = systemEntry(resultA.uuid, sid);
  assert.equal(
    leafContextMismatch([u1, callA, callB, resultA, tail]),
    undefined,
  );
});

test("leaf: a thinking-only leaf ends the climb, so the tail row under it stays", () => {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const a1 = assistantEntry(u1.uuid, sid);
  const tail = systemEntry(a1.uuid, sid);
  const thinkingOnly = thinkingEntry(tail.uuid, sid, "msg_thinking_only");
  assert.equal(leafContextMismatch([u1, a1, tail, thinkingOnly]), undefined);
});

test("criterion 1: a system row after an interrupted group defers its judgement to the next turn opener", () => {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const callA = callEntry(u1.uuid, sid, "msg_partial", "toolu_A", "T1");
  const callB = callEntry(callA.uuid, sid, "msg_partial", "toolu_B", "T2");
  const resultA = resultEntry(callA, sid, "T3");
  const command = systemEntry(resultA.uuid, sid);
  const interrupted = [u1, callA, callB, resultA, command];
  // At the file end the group is the last response: healed, so callB stays.
  assertContextAtMatchesLoader(interrupted);
  const byUuid = entriesByUuid(interrupted);
  assert.ok(
    !toContextTree(
      buildTree(interrupted, () => {}),
      byUuid,
    ).excluded.has(callB.uuid),
  );
  // A later prompt makes callB dead.
  const continued = [...interrupted, userEntry(command.uuid, sid)];
  assertContextAtMatchesLoader(continued);
  assert.ok(
    toContextTree(
      buildTree(continued, () => {}),
      entriesByUuid(continued),
    ).excluded.has(callB.uuid),
  );
});

test("criterion 1 divergences on corrupt files, enumerated", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const e3 = userEntry(e2.uuid, sid);

  // A re-persisted copy of 2 with a different parent: buildTree is
  // first-wins, the loader last-wins (docs/specs/session-tree.md, Edge
  // cases).
  const rewrittenCopy: SessionEntry = { ...e2, parentUuid: null };
  const duplicated = [e1, e2, rewrittenCopy, e3];
  assert.deepEqual(
    toContextTree(
      buildTree(duplicated, () => {}),
      entriesByUuid(duplicated),
    )
      .contextAt({ uuid: e3.uuid })
      .map((ref) => ref.uuid),
    [e1.uuid, e2.uuid, e3.uuid],
  );
  assert.deepEqual(
    loadedContext(duplicated, () => {}).map((ref) => ref.uuid),
    [e2.uuid, e3.uuid],
  );

  // An invalid boundary (unknown preserved uuid): buildTree skips the
  // relink, the loader degrades it to a wipe.
  const invalid = boundaryEntry({
    sessionId: sid,
    uuids: [uuid()],
    anchor: "own",
    logicalParentUuid: e2.uuid,
  });
  const wiped = [e1, e2, invalid, e3];
  assert.deepEqual(
    toContextTree(
      buildTree(wiped, () => {}),
      entriesByUuid(wiped),
    )
      .contextAt({ uuid: e3.uuid })
      .map((ref) => ref.uuid),
    [e1.uuid, e2.uuid, e3.uuid],
  );
  assert.deepEqual(
    loadedContext(wiped, () => {}).map((ref) => ref.uuid),
    [e3.uuid],
  );
});
