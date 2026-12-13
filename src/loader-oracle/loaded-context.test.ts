/**
 * Test cases transliterated from the decompiled loader transform recorded
 * in docs/specs/session-tree.md "Ground truth"; probe ids (e.g. P10,
 * p14) cite docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import {
  asSessionId,
  newEntryId,
  newSessionId,
  type EntryId,
} from "../core/ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "../core/session/file.ts";
import type { OnInvalid } from "../core/tree/build-tree.ts";
import { loadedContext } from "./loaded-context.ts";
import { failOnInvalid } from "../core/tree/build-tree-fixtures.ts";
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

const loadedContextEntryIds = (
  entries: SessionEntry[],
  onInvalid: OnInvalid,
): EntryId[] => loadedContext(entries, onInvalid).map((ref) => ref.entryId);

/** onInvalid sink for well-formed files: any diagnostic is a test failure. */
// --- loadedContext: no transform -------------------------------------------

test("no boundary: the raw walk from the last entry (later branch wins)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId }); // abandoned branch
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId }); // active branch (later in file)
  assert.deepEqual(loadedContextEntryIds([u1, a1, u2a, u2b], failOnInvalid), [
    u1.uuid,
    a1.uuid,
    u2b.uuid,
  ]);
});

test("a metadata-less boundary cuts like a wipe (named divergence)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const wipeBoundaryEntry = boundaryEntry({
    sessionId,
    compactMetadata: { trigger: "auto" },
  });
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, wipeBoundaryEntry], failOnInvalid),
    [],
  );
  // The binary loads a file with NO metadata-bearing boundary untransformed;
  // our normalization cuts at the last boundary instead (hand-crafted/legacy
  // files only — see Edge cases in docs/specs/session-tree.md). The
  // post-boundary turn's parent is cut, so it stands alone.
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, wipeBoundaryEntry, u2], failOnInvalid),
    [u2.uuid],
  );
});

// --- loadedContext: the cut without rules -----------------------------------

test("a trailing metadata-less boundary supersedes an earlier metadata boundary, preserving nothing", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const withMeta = boundaryEntry({ sessionId, preservedUuids: [a1.uuid] });
  const wipeBoundaryEntry = boundaryEntry({
    sessionId,
    compactMetadata: { trigger: "auto" },
  });
  const entries = [u1, a1, withMeta, wipeBoundaryEntry];
  assert.deepEqual(loadedContextEntryIds(entries, failOnInvalid), []);
  // A post-boundary turn whose parent was cut reparents onto the wipe's
  // tail — the boundary itself — so it stands alone.
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  assert.deepEqual(loadedContextEntryIds([...entries, u2], failOnInvalid), [
    u2.uuid,
  ]);
});

test("P10 (see file comment): a trailing valid empty-uuids boundary wipes the context", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const wipe = boundaryEntry({ sessionId, preservedUuids: [] });
  assert.deepEqual(loadedContextEntryIds([u1, a1, wipe], failOnInvalid), []);
});

// --- loadedContext: invalid boundary degrades to a wipe -----------------------

test("a missing preserved uuid degrades the boundary to a wipe (named divergence)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [a1.uuid, newEntryId()],
    anchorUuid: summaryEntryId,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const invalidMessages: string[] = [];
  const collectInvalid = (message: string): void => {
    invalidMessages.push(message);
  };
  // No rewrite: the walk from the summary ends at the boundary.
  assert.deepEqual(loadedContext([u1, a1, boundary, summary], collectInvalid), [
    { entryId: summaryEntryId },
  ]);
  assert.match(invalidMessages[0]!, /names no earlier entry/);
  // The binary aborts the transform and loads raw parents, which would give
  // [u1, a1, u2] here; degrading to a wipe cuts pre-boundary history
  // instead, so the turn reparents onto the boundary and stands alone.
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, boundary, summary, u2], collectInvalid),
    [u2.uuid],
  );
});

test("duplicated uuid in the preserved list degrades the same way (fail-closed divergence; binary rewrites unchecked, p14; see file comment)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [a1.uuid, a1.uuid],
    anchorUuid: summaryEntryId,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const invalidMessages: string[] = [];
  assert.deepEqual(
    loadedContext([u1, a1, boundary, summary], (message) =>
      invalidMessages.push(message),
    ),
    [{ entryId: summaryEntryId }],
  );
  assert.match(invalidMessages[0]!, /duplicated uuid/);
});

test("an anchor among the preserved uuids degrades the same way", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  // Every preserved uuid names a file entry — the anchor-in-list rejection
  // is the only invalid reason in play.
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
    anchorUuid: a1.uuid,
  });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const invalidMessages: string[] = [];
  // The wipe cuts pre-boundary history; the post-boundary turn reparents
  // onto the boundary and stands alone.
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, boundary, u2], (message) =>
      invalidMessages.push(message),
    ),
    [u2.uuid],
  );
  assert.match(invalidMessages[0]!, /anchorUuid appears/);
});

// --- loadedContext: the rules -------------------------------------------------

test("up_to shape: chain rewrite hangs the preserved uuids under the summary; the tail is the leaf", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u2.uuid, a2.uuid],
    anchorUuid: summaryEntryId,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const base = [u1, a1, u2, a2, boundary, summary];
  // The file ends at the summary — the anchor — so the leaf is the
  // preserved tail: the preserved uuids are PRESENTED after the summary.
  assert.deepEqual(loadedContext(base, failOnInvalid), [
    { entryId: summaryEntryId },
    { entryId: u2.uuid, viaBoundary: boundary.uuid },
    { entryId: a2.uuid, viaBoundary: boundary.uuid },
  ]);
  // A post-boundary turn parents onto the preserved tail and chains on.
  const u3 = userEntry({ parentUuid: a2.uuid, sessionId });
  assert.deepEqual(loadedContextEntryIds([...base, u3], failOnInvalid), [
    summaryEntryId,
    u2.uuid,
    a2.uuid,
    u3.uuid,
  ]);
});

test("from shape: the anchor-child rule reparents the summary onto the preserved tail; the summary ref is bare", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  const summary = summaryEntry({ parentUuid: boundary.uuid, sessionId });
  // u2 is abandoned by the rewind and cut away.
  assert.deepEqual(
    loadedContext([u1, a1, u2, boundary, summary], failOnInvalid),
    [
      { entryId: u1.uuid, viaBoundary: boundary.uuid },
      { entryId: a1.uuid, viaBoundary: boundary.uuid },
      { entryId: summary.uuid },
    ],
  );
});

test("no-summary boundary: the context is exactly the preserved uuids", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const boundary = boundaryEntry({ sessionId, preservedUuids: [u2.uuid] });
  assert.deepEqual(loadedContext([u1, a1, u2, boundary], failOnInvalid), [
    { entryId: u2.uuid, viaBoundary: boundary.uuid },
  ]);
});

test("stacked boundaries: the last one wins entirely", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const first = boundaryEntry({ sessionId, preservedUuids: [a1.uuid] });
  const second = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, first, second], failOnInvalid),
    [u1.uuid, a1.uuid],
  );
});

test("a truncated file ignores later boundaries", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = boundaryEntry({ sessionId, preservedUuids: [a1.uuid] });
  // "Context when a1 first appeared": the boundary does not exist yet.
  const entries = [u1, a1, boundary];
  assert.deepEqual(loadedContextEntryIds(entries.slice(0, 2), failOnInvalid), [
    u1.uuid,
    a1.uuid,
  ]);
  assert.deepEqual(loadedContextEntryIds(entries, failOnInvalid), [a1.uuid]);
});

test("orphan reparent lands a surviving turn on the preserved tail", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = boundaryEntry({ sessionId, preservedUuids: [a1.uuid] });
  // Hand-crafted: a post-boundary turn parenting onto the deleted u1.
  const u2 = userEntry({ parentUuid: u1.uuid, sessionId });
  assert.deepEqual(loadedContext([u1, a1, boundary, u2], failOnInvalid), [
    { entryId: a1.uuid, viaBoundary: boundary.uuid },
    { entryId: u2.uuid },
  ]);
});

// --- loadedContext: leaf selection ------------------------------------------

test("the leaf climb starts at the last file entry; the system entry trailing the leaf loads after it", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
    anchorUuid: summaryEntryId,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  // Two branches off the preserved tail: the later one wins.
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId });
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId });
  // A trailing system entry: the climb finds the nearest user/assistant,
  // the leaf, and the entry loads as a row trailing it.
  const duration = systemEntry({ parentUuid: u2b.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, a1, boundary, summary, u2a, u2b, duration],
      failOnInvalid,
    ),
    [summaryEntryId, u1.uuid, a1.uuid, u2b.uuid, duration.uuid],
  );
});

test("rows trailing the leaf load depth-first, siblings in timestamp order (p22)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const trailing = (parentId: EntryId, timestamp: string) => ({
    ...systemEntry({ parentUuid: parentId, sessionId }),
    timestamp,
  });
  const later = trailing(a1.uuid, "T3");
  const earlier = trailing(a1.uuid, "T1");
  const underEarlier = trailing(earlier.uuid, "T4");
  const underLater = trailing(later.uuid, "T2");
  // A user row under a trailing row is another branch, not a trailing row.
  const otherBranch = userEntry({ parentUuid: earlier.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, a1, otherBranch, later, earlier, underEarlier, underLater],
      failOnInvalid,
    ),
    [u1, a1, earlier, underEarlier, later, underLater].map(
      (entry) => entry.uuid,
    ),
  );
});

test("a uuid counts at its first occurrence: a copy re-persisted after the boundary is still cut, and a copy of the boundary does not move the cut", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = boundaryEntry({ sessionId, preservedUuids: [] });
  const summary = summaryEntry({ parentUuid: boundary.uuid, sessionId });
  const u2 = userEntry({ parentUuid: summary.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, a1, boundary, summary, u2, { ...a1 }],
      failOnInvalid,
    ),
    [summary.uuid, u2.uuid],
  );
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, a1, boundary, summary, u2, { ...boundary }, { ...summary }, a2],
      failOnInvalid,
    ),
    [summary.uuid, u2.uuid, a2.uuid],
  );
});

// --- loadedContext: duplicated raw uuids --------------------------------------

test("duplicated raw uuids (re-persisted copies) are tolerated silently, last-wins", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  // The CLI re-persists dropped history (materialized parents) right before
  // a later /compact; the new boundary then cuts the copies away.
  const u1Copy = { ...u1 };
  const a1Copy = { ...a1 };
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u2.uuid, a2.uuid],
    anchorUuid: summaryEntryId,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  assert.deepEqual(
    loadedContext(
      [u1, a1, u2, a2, u1Copy, a1Copy, boundary, summary],
      failOnInvalid,
    ),
    [
      { entryId: summaryEntryId },
      { entryId: u2.uuid, viaBoundary: boundary.uuid },
      { entryId: a2.uuid, viaBoundary: boundary.uuid },
    ],
  );
});

// --- loadedContext: stage 3 (parallel-group expansion) -----------------------

/** The readonly-fold shape (parity fixture readonly-fold.jsonl, turn
 *  xbYKZyKk): thinking → callA; callB chains off callA; resultB is written
 *  FIRST (child of callB), resultA last; the continuation parents on
 *  resultA, the last-written result. The walk alone loses callB and
 *  resultB. */
function parallelTurnFixture(): {
  entries: SessionEntry[];
  uuids: Record<
    "u1" | "thinking" | "callA" | "callB" | "resultA" | "resultB" | "u2",
    EntryId
  >;
} {
  const sessionId = newSessionId();
  const messageId = "msg_parallel";
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
    timestamp: "T1",
  });
  const callA = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_A",
    timestamp: "T2",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_B",
    timestamp: "T3",
  });
  const resultB = resultEntry(callB, { sessionId, timestamp: "T4" });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T5" });
  const u2 = userEntry({ parentUuid: resultA.uuid, sessionId });
  return {
    entries: [u1, thinking, callA, callB, resultB, resultA, u2],
    uuids: {
      u1: u1.uuid,
      thinking: thinking.uuid,
      callA: callA.uuid,
      callB: callB.uuid,
      resultA: resultA.uuid,
      resultB: resultB.uuid,
      u2: u2.uuid,
    },
  };
}

test("stage 3: the off-path call and result splice after the group's last on-chain assistant", () => {
  const { entries, uuids: entryIds } = parallelTurnFixture();
  const { u1, thinking, callA, callB, resultA, resultB, u2 } = entryIds;
  assert.deepEqual(loadedContextEntryIds(entries, failOnInvalid), [
    u1,
    thinking,
    callA,
    callB,
    resultB,
    resultA,
    u2,
  ]);
  // `.at(-1)` leaf invariant: the chain tip is the file's last entry.
  assert.equal(loadedContextEntryIds(entries, failOnInvalid).at(-1), u2);
});

test("stage 3: a post-boundary parallel turn recovers as bare refs after the preserved chain", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = boundaryEntry({ sessionId, preservedUuids: [a1.uuid] });
  const messageId = "msg_postboundary";
  const thinking = thinkingEntry({
    parentUuid: a1.uuid,
    sessionId,
    apiMessageId: messageId,
    timestamp: "T1",
  });
  const callA = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_A",
    timestamp: "T2",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_B",
    timestamp: "T3",
  });
  const resultB = resultEntry(callB, { sessionId, timestamp: "T4" });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T5" });
  const u2 = userEntry({ parentUuid: resultA.uuid, sessionId });
  assert.deepEqual(
    loadedContext(
      [u1, a1, boundary, thinking, callA, callB, resultB, resultA, u2],
      failOnInvalid,
    ),
    [
      { entryId: a1.uuid, viaBoundary: boundary.uuid },
      { entryId: thinking.uuid },
      { entryId: callA.uuid },
      { entryId: callB.uuid },
      { entryId: resultB.uuid },
      { entryId: resultA.uuid },
      { entryId: u2.uuid },
    ],
  );
});

test("stage 3: a pair cut away by a boundary is NOT recovered (p20-part1; see file comment)", () => {
  // A preserved list may omit a COMPLETE call/result pair of a parallel turn:
  // the cut removes the pair from the recovery universe, so the
  // exclusion is presented as-is.
  const { entries, uuids: entryIds } = parallelTurnFixture();
  const sessionId = asSessionId(entries[0]!.sessionId as string);
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [
      entryIds.u1,
      entryIds.thinking,
      entryIds.callA,
      entryIds.resultA,
    ],
  });
  const refs = loadedContext([...entries, boundary], failOnInvalid);
  assert.deepEqual(
    refs,
    [entryIds.u1, entryIds.thinking, entryIds.callA, entryIds.resultA].map(
      (entryUuid) => ({
        entryId: entryUuid,
        viaBoundary: boundary.uuid,
      }),
    ),
  );
});

test("stage 3: a sibling cut away by a boundary is NOT recovered (p20-part1; see file comment)", () => {
  const sessionId = newSessionId();
  const messageId = "msg_excluded";
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
    timestamp: "T1",
  });
  const call = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_X",
    timestamp: "T2",
  });
  const result = resultEntry(call, { sessionId, timestamp: "T3" });
  // The list deliberately omits the thinking sibling: the loader
  // presents the exclusion as-is because the cut removes the sibling from
  // the recovery universe.
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [call.uuid, result.uuid],
  });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, thinking, call, result, boundary],
      failOnInvalid,
    ),
    [call.uuid, result.uuid],
  );
});

test("stage 3: a tail chain under a group result is recovered in file order (pinned by the parallel-group skill-body sdk test)", () => {
  const { entries, next } = skillTailFixture();
  assert.deepEqual(
    loadedContextEntryIds([...entries, next], failOnInvalid),
    [...entries, next].map((entry) => entry.uuid),
  );
});

test("stage 3: a tail chain that continues into a non-tail entry is not recovered", () => {
  const { entries, next } = skillTailFixture();
  const attachment = entries.at(-2)!;
  const branch = userEntry({
    parentUuid: attachment.uuid,
    sessionId: asSessionId(attachment.sessionId as string),
  });
  assert.deepEqual(
    loadedContextEntryIds([...entries, branch, next], failOnInvalid),
    [...entries.slice(0, 6), entries.at(-1)!, next].map((entry) => entry.uuid),
  );
});

test("stage 3: a tail chain under an on-chain tail row of the span goes right after that row", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_anchored",
    callId: "toolu_A",
  });
  const result = resultEntry(call, { sessionId });
  const onChain = systemEntry({ parentUuid: result.uuid, sessionId });
  const onChainNext = systemEntry({ parentUuid: onChain.uuid, sessionId });
  const offChain = systemEntry({ parentUuid: onChain.uuid, sessionId });
  const offChainNext = systemEntry({ parentUuid: offChain.uuid, sessionId });
  const u2 = userEntry({ parentUuid: onChainNext.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, call, result, onChain, onChainNext, offChain, offChainNext, u2],
      failOnInvalid,
    ),
    [u1, call, result, onChain, offChain, offChainNext, onChainNext, u2].map(
      (entry) => entry.uuid,
    ),
  );
});

test("stage 3: a preserved tail row the leaf climb cut off is recovered relinked", () => {
  const sessionId = newSessionId();
  const messageId = "msg_preserved_tail";
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
    timestamp: "T1",
  });
  const call = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_X",
    timestamp: "T2",
  });
  const result = resultEntry(call, { sessionId, timestamp: "T3" });
  const attachment: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: result.uuid,
    type: "attachment",
    sessionId,
    attachment: { type: "total_tokens_reminder" },
  };
  const preserved = [thinking, call, result, attachment];
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: preserved.map((entry) => entry.uuid),
    anchorUuid: summaryEntryId,
    logicalParentUuid: attachment.uuid,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  assert.deepEqual(
    loadedContext([u1, ...preserved, boundary, summary], failOnInvalid),
    [
      { entryId: summaryEntryId },
      ...preserved.map((entry) => ({
        entryId: entry.uuid,
        viaBoundary: boundary.uuid,
      })),
    ],
  );
});

test("stage 3: single-call and interleaved same-id turns pass through untouched", () => {
  const sessionId = newSessionId();
  // Single call.
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_single",
    callId: "toolu_S",
    timestamp: "T1",
  });
  const result = resultEntry(call, { sessionId, timestamp: "T2" });
  const u2 = userEntry({ parentUuid: result.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, call, result, u2], failOnInvalid),
    [u1.uuid, call.uuid, result.uuid, u2.uuid],
  );
  // Interleaved: call → result → call → result, one message.id, fully
  // on-chain (a later call parents onto the already-arrived result —
  // observed in real sessions, e.g. group gzs8Qh in session 4d92f439).
  const callA = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_inter",
    callId: "toolu_IA",
    timestamp: "T1",
  });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T2" });
  const callB = callEntry({
    parentUuid: resultA.uuid,
    sessionId,
    apiMessageId: "msg_inter",
    callId: "toolu_IB",
    timestamp: "T3",
  });
  const resultB = resultEntry(callB, { sessionId, timestamp: "T4" });
  const u3 = userEntry({ parentUuid: resultB.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, callA, resultA, callB, resultB, u3],
      failOnInvalid,
    ),
    [u1.uuid, callA.uuid, resultA.uuid, callB.uuid, resultB.uuid, u3.uuid],
  );
});

// --- loadedContext: stage 4 (resume sanitization) ----------------------------

test("stage 4: a result-less tool_use entry before a later turn is dropped (p20-kill1-later's cut; see file comment)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const call = callEntry({
    parentUuid: a1.uuid,
    sessionId,
    apiMessageId: "msg_killed",
    callId: "toolu_K",
    timestamp: "T1",
  });
  const u2 = userEntry({ parentUuid: call.uuid, sessionId });
  assert.deepEqual(loadedContextEntryIds([u1, a1, call, u2], failOnInvalid), [
    u1.uuid,
    a1.uuid,
    u2.uuid,
  ]);
  // Two calls, zero results: both dropped, the text sibling kept.
  const text = {
    ...assistantEntry({ parentUuid: u1.uuid, sessionId }),
    message: {
      role: "assistant",
      id: "msg_killed2",
      content: [{ type: "text", text: "ok" }],
    },
  };
  const callA = callEntry({
    parentUuid: text.uuid,
    sessionId,
    apiMessageId: "msg_killed2",
    callId: "toolu_A",
    timestamp: "T1",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: "msg_killed2",
    callId: "toolu_B",
    timestamp: "T2",
  });
  const u3 = userEntry({ parentUuid: callB.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, text, callA, callB, u3], failOnInvalid),
    [u1.uuid, text.uuid, u3.uuid],
  );
});

test("stage 4: a trailing turn cut off before any result keeps its calls (p20-kill0, healed; see file comment)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const text = {
    ...assistantEntry({ parentUuid: u1.uuid, sessionId }),
    message: {
      role: "assistant",
      id: "msg_killed",
      content: [{ type: "text", text: "ok" }],
    },
  };
  const callA = callEntry({
    parentUuid: text.uuid,
    sessionId,
    apiMessageId: "msg_killed",
    callId: "toolu_A",
    timestamp: "T1",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: "msg_killed",
    callId: "toolu_B",
    timestamp: "T2",
  });
  assert.deepEqual(
    loadedContextEntryIds([u1, text, callA, callB], failOnInvalid),
    [u1.uuid, text.uuid, callA.uuid, callB.uuid],
  );
});

test("stage 4: an interrupted trailing turn keeps its unanswered calls (p20-kill1, healed; see file comment), tail rows after its result aside; a later turn makes them dead (p20-kill1-later)", () => {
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
  assert.deepEqual(
    loadedContextEntryIds([u1, callA, callB, resultA], failOnInvalid),
    [u1.uuid, callA.uuid, callB.uuid, resultA.uuid],
  );
  const tail = systemEntry({ parentUuid: resultA.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, callA, callB, resultA, tail], failOnInvalid),
    [u1.uuid, callA.uuid, callB.uuid, resultA.uuid, tail.uuid],
  );
  const u2 = userEntry({ parentUuid: resultA.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, callA, callB, resultA, u2], failOnInvalid),
    [u1.uuid, callA.uuid, resultA.uuid, u2.uuid],
  );
});

test("stage 4: the heal covers the last response whatever system and in-turn user rows trail it (p20-kill1-trailing-system; see file comment)", () => {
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
  const healed = [u1.uuid, callA.uuid, callB.uuid, resultA.uuid];
  const localCommand: SessionEntry = {
    uuid: newEntryId(),
    parentUuid: resultA.uuid,
    type: "system",
    subtype: "local_command",
    sessionId,
  };
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, callA, callB, resultA, localCommand],
      failOnInvalid,
    ),
    // Stage 3 recovers the system row as a tail of the group.
    [...healed, localCommand.uuid],
  );
  const companion = {
    ...userEntry({ parentUuid: resultA.uuid, sessionId }),
    sourceToolUseID: "toolu_A",
  };
  assert.deepEqual(
    loadedContextEntryIds(
      [u1, callA, callB, resultA, companion],
      failOnInvalid,
    ),
    [...healed, companion.uuid],
  );
  // A later response supersedes the group: its unanswered call is dead.
  const a2 = assistantEntry({ parentUuid: resultA.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, callA, callB, resultA, a2], failOnInvalid),
    [u1.uuid, callA.uuid, resultA.uuid, a2.uuid],
  );
});

test("a rewind past a compaction loads the last boundary's chain, the rewound turn reattached under its preserved tail", () => {
  // Shaped like a real 2.1.332 session: two compactions, then a rewind to
  // a prompt before the second. The rewound prompt's parent (a
  // turn_duration) was cut by boundary 2, so it lands on boundary 2's
  // preserved tail. A native resume of the real session loaded exactly
  // this chain, though the live process that rewound had shown summary 1's
  // (FINDINGS "Rewind past a compaction").
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const summary1EntryId = newEntryId();
  const boundary1 = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
    anchorUuid: summary1EntryId,
  });
  const summary1 = summaryEntry({
    parentUuid: boundary1.uuid,
    sessionId,
    uuid: summary1EntryId,
  });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  const duration: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: a2.uuid,
    type: "system",
    subtype: "turn_duration",
    sessionId,
  };
  const u3 = userEntry({ parentUuid: duration.uuid, sessionId });
  const a3 = assistantEntry({ parentUuid: u3.uuid, sessionId });
  const summary2EntryId = newEntryId();
  const boundary2 = boundaryEntry({
    sessionId,
    preservedUuids: [u3.uuid, a3.uuid],
    anchorUuid: summary2EntryId,
  });
  const summary2 = summaryEntry({
    parentUuid: boundary2.uuid,
    sessionId,
    uuid: summary2EntryId,
  });
  const rewound = userEntry({ parentUuid: duration.uuid, sessionId });
  const rewoundReply = assistantEntry({ parentUuid: rewound.uuid, sessionId });
  // The rewind writes a checkpoint naming no leaf (a nil uuid, explicit).
  const rewindCheckpoint: SessionEntry = {
    type: "last-prompt",
    leafUuid: "00000000-0000-0000-0000-000000000000",
    explicit: true,
    sessionId,
  };
  const modelCommand: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: rewoundReply.uuid,
    type: "system",
    subtype: "local_command",
    sessionId,
  };
  const lastCheckpoint: SessionEntry = {
    type: "last-prompt",
    leafUuid: modelCommand.uuid,
    sessionId,
  };
  assert.deepEqual(
    loadedContext(
      [
        ...[u1, a1, boundary1, summary1, u2, a2, duration, u3, a3],
        ...[boundary2, summary2, rewound, rewindCheckpoint, rewoundReply],
        ...[modelCommand, lastCheckpoint],
      ],
      failOnInvalid,
    ),
    [
      { entryId: summary2EntryId },
      { entryId: u3.uuid, viaBoundary: boundary2.uuid },
      { entryId: a3.uuid, viaBoundary: boundary2.uuid },
      { entryId: rewound.uuid },
      { entryId: rewoundReply.uuid },
      { entryId: modelCommand.uuid },
    ],
  );
});

test("stage 4: a thinking-only turn is dropped whole (p19; see file comment), including one reduced by the call drop", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  // Pure thinking-only turn.
  const lone = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_lone",
    timestamp: "T1",
  });
  assert.deepEqual(loadedContextEntryIds([u1, lone], failOnInvalid), [u1.uuid]);
  // thinking + result-less call before a later turn: the call drop
  // reduces the group to thinking-only, which then drops too.
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_reduced",
    timestamp: "T1",
  });
  const call = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: "msg_reduced",
    callId: "toolu_R",
    timestamp: "T2",
  });
  const u2 = userEntry({ parentUuid: call.uuid, sessionId });
  assert.deepEqual(
    loadedContextEntryIds([u1, thinking, call, u2], failOnInvalid),
    [u1.uuid, u2.uuid],
  );
  // A thinking sibling of a COMPLETED call stays (the group is not
  // thinking-only).
  const thinking2 = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_kept",
    timestamp: "T1",
  });
  const call2 = callEntry({
    parentUuid: thinking2.uuid,
    sessionId,
    apiMessageId: "msg_kept",
    callId: "toolu_C",
    timestamp: "T2",
  });
  const result2 = resultEntry(call2, { sessionId, timestamp: "T3" });
  assert.deepEqual(
    loadedContextEntryIds([u1, thinking2, call2, result2], failOnInvalid),
    [u1.uuid, thinking2.uuid, call2.uuid, result2.uuid],
  );
});

// --- loadedContext: corruption -------------------------------------------------

test("a boundary with a raw parentUuid is reported as producer drift", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = {
    ...boundaryEntry({ sessionId, preservedUuids: [a1.uuid] }),
    parentUuid: a1.uuid,
  };
  const invalidMessages: string[] = [];
  // The transform itself still runs — the banner is a drift alarm, not
  // a degradation.
  assert.deepEqual(
    loadedContextEntryIds([u1, a1, boundary], (message) =>
      invalidMessages.push(message),
    ),
    [a1.uuid],
  );
  assert.match(invalidMessages[0]!, /raw parentUuid/);
});

test("a parentUuid cycle is reported and the walk stops", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const cyclic = { ...u1, parentUuid: a1.uuid };
  const invalidMessages: string[] = [];
  assert.deepEqual(
    loadedContext([cyclic, a1], (message) => invalidMessages.push(message)),
    [{ entryId: cyclic.uuid }, { entryId: a1.uuid }],
  );
  assert.match(invalidMessages[0]!, /cycle/);
});
