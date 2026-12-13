/**
 * Fixtures follow the concrete examples in docs/specs/session-tree.md;
 * probe ids (e.g. P10) cite
 * docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import { newEntryId, newSessionId, type EntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "../session/file.ts";
import { buildTree, SessionTreeBuilder } from "./build-tree.ts";
import { failOnInvalid } from "./build-tree-fixtures.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

/** onInvalid sink for well-formed files: any diagnostic is a test failure. */
// --- native shapes (session-tree.md's concrete examples) ---------------------------

test("up_to shape: block right after its anchor's row, decorated post entries", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid, e4.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: e4.uuid,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const e5 = userEntry({ parentUuid: e4.uuid, sessionId });
  const tree = buildTree(
    [e1, e2, e3, e4, boundary, summary, e5],
    failOnInvalid,
  );
  // Materialization order: raw rows at file position, the block right
  // after the summary (its anchor, which arrives after the boundary), so
  // every row follows its parent.
  assert.deepEqual(
    [...tree],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
      [boundary.uuid, e4.uuid],
      [summaryEntryId, boundary.uuid],
      [`${e3.uuid}@${boundary.uuid}`, summaryEntryId],
      [`${e4.uuid}@${boundary.uuid}`, `${e3.uuid}@${boundary.uuid}`],
      [e5.uuid, `${e4.uuid}@${boundary.uuid}`],
    ],
  );
});

test("from shape: anchor-child rule places the summary under the relinked tail", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const fromBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const fromSummary = summaryEntry({
    parentUuid: fromBoundary.uuid,
    sessionId,
  });
  const e5 = userEntry({ parentUuid: fromSummary.uuid, sessionId });
  const tree = buildTree(
    [e1, e2, e3, e4, fromBoundary, fromSummary, e5],
    failOnInvalid,
  );
  assert.deepEqual(
    [...tree],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
      [fromBoundary.uuid, e2.uuid],
      [`${e1.uuid}@${fromBoundary.uuid}`, fromBoundary.uuid],
      [`${e2.uuid}@${fromBoundary.uuid}`, `${e1.uuid}@${fromBoundary.uuid}`],
      [fromSummary.uuid, `${e2.uuid}@${fromBoundary.uuid}`],
      [e5.uuid, fromSummary.uuid],
    ],
  );
});

test("stacked boundaries: only the latest boundary decorates", () => {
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
  const tree = buildTree(
    [e1, e2, e3, e4, b1, s1, e5, e6, b2, s2, e7],
    failOnInvalid,
  );
  assert.equal(tree.get(b1.uuid), e4.uuid);
  assert.equal(tree.get(e5.uuid), `${e4.uuid}@${b1.uuid}`);
  assert.equal(tree.get(e6.uuid), e5.uuid);
  // b2's logicalParent e6 is not preserved by b1 → raw anchor.
  assert.equal(tree.get(b2.uuid), e6.uuid);
  assert.equal(tree.get(`${e5.uuid}@${b2.uuid}`), s2EntryId);
  assert.equal(tree.get(`${e6.uuid}@${b2.uuid}`), `${e5.uuid}@${b2.uuid}`);
  // e7 resolves through b2, the latest boundary — not b1.
  assert.equal(tree.get(e7.uuid), `${e6.uuid}@${b2.uuid}`);
});

test("a boundary with no applicable relink ends the previous boundary's effect", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const b1 = boundaryEntry({
    sessionId,
    preservedUuids: [e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const bare: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: null,
    logicalParentUuid: e2.uuid,
    type: "system",
    subtype: "compact_boundary",
    sessionId,
    compactMetadata: { trigger: "auto" },
  };
  // e3 parents onto e2, preserved by b1 — but bare is now the latest
  // boundary, so the reference stays raw.
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const tree = buildTree([e1, e2, b1, bare, e3], failOnInvalid);
  assert.equal(tree.get(e3.uuid), e2.uuid);
});

// --- corrupt shapes ----------------------------------------------------------

test("invalid relink: no block, boundary keeps its anchor, reported", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e2.uuid, newEntryId()],
    logicalParentUuid: e2.uuid,
  });
  const invalidMessages: string[] = [];
  const tree = buildTree([e1, e2, boundary], (message) =>
    invalidMessages.push(message),
  );
  assert.deepEqual(
    [...tree],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [boundary.uuid, e2.uuid],
    ],
  );
  assert.match(invalidMessages[0]!, /names no earlier entry/);
});

test("dangling up_to anchor: the block roots and is reported", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  // The anchor names a summary entry that never arrives.
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid],
    anchorUuid: newEntryId(),
    logicalParentUuid: e1.uuid,
  });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const invalidMessages: string[] = [];
  const tree = buildTree([e1, boundary, e2], (message) =>
    invalidMessages.push(message),
  );
  // The block is materialized at end of file; e2, whose decorated parent
  // is a pending block row, is deferred with it.
  assert.deepEqual(
    [...tree],
    [
      [e1.uuid, null],
      [boundary.uuid, e1.uuid],
      [`${e1.uuid}@${boundary.uuid}`, null],
      [e2.uuid, `${e1.uuid}@${boundary.uuid}`],
    ],
  );
  assert.match(invalidMessages[0]!, /names no tree occurrence/);
});

// --- duplicated raw uuids (re-persisted copies) ------------------------------

test("duplicate occurrence keys are first-wins and silent", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const bOld = boundaryEntry({
    sessionId,
    preservedUuids: [e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const bNew = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid],
    logicalParentUuid: e3.uuid,
  });
  // Re-persisted copies (materialized parents) after the new boundary: the
  // copy's edge must not overwrite, and the re-appended old boundary must
  // not displace bNew as the latest boundary.
  const e1Copy = { ...e1, parentUuid: e2.uuid };
  const bOldCopy = { ...bOld };
  const e4 = userEntry({ parentUuid: e3.uuid, sessionId });
  const tree = buildTree(
    [e1, e2, bOld, e3, bNew, e1Copy, bOldCopy, e4],
    failOnInvalid,
  );
  // The re-persist block contributes nothing: same tree as the file
  // without the duplicates.
  assert.deepEqual(
    tree,
    buildTree([e1, e2, bOld, e3, bNew, e4], failOnInvalid),
  );
  // One raw occurrence per uuid, first edge kept.
  assert.equal(tree.get(e1.uuid), null);
  // e4 resolves through bNew — the re-appended bOld did not become latest.
  assert.equal(tree.get(e4.uuid), `${e3.uuid}@${bNew.uuid}`);
  assert.equal(
    [...tree.keys()].filter((key) => key.startsWith(e1.uuid)).length,
    1, // exactly one raw occurrence — the copy emitted nothing
  );
});

// --- misc ---------------------------------------------------------------------

test("uuid-less entries get no occurrence", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const snapshot: SessionEntry = { type: "file-history-snapshot" };
  const tree = buildTree([snapshot, e1], failOnInvalid);
  assert.deepEqual([...tree], [[e1.uuid, null]]);
});

test("empty-uuids boundary (P10; see file comment): no block, no decoration, stays anchored", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const wipe = boundaryEntry({
    sessionId,
    preservedUuids: [],
    logicalParentUuid: e2.uuid,
  });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const tree = buildTree([e1, e2, wipe, e3], failOnInvalid);
  assert.deepEqual(
    [...tree],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [wipe.uuid, e2.uuid],
      [e3.uuid, e2.uuid],
    ],
  );
});

// --- rolling builder ----------------------------------------------------------

test("awaitingAnchors names the boundary until its summary arrives; push after finish throws", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: e1.uuid,
  });
  const builder = new SessionTreeBuilder(failOnInvalid);
  builder.pushAll([e1, boundary]);
  assert.deepEqual(builder.awaitingAnchors, [boundary.uuid]);
  // The block is absent from the live view, not provisional.
  assert.deepEqual(builder.nodes, [e1.uuid, boundary.uuid]);
  builder.push(
    summaryEntry({
      parentUuid: boundary.uuid,
      sessionId,
      uuid: summaryEntryId,
    }),
  );
  assert.deepEqual(builder.awaitingAnchors, []);
  assert.deepEqual(builder.nodes, [
    e1.uuid,
    boundary.uuid,
    summaryEntryId,
    `${e1.uuid}@${boundary.uuid}`,
  ]);
  builder.finish();
  assert.throws(
    () => builder.push(userEntry({ parentUuid: e1.uuid, sessionId })),
    /push after finish/,
  );
});
