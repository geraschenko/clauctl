/**
 * The relink rules, transliterated from the decompiled loader transform
 * recorded in docs/specs/session-tree.md "Ground truth"; probe ids (e.g.
 * p14) cite docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import { newEntryId, newSessionId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compactBoundaryOf,
  effectiveParent,
  invalidRelinkReason,
  parentOfPreserved,
} from "./relink.ts";
import { boundaryEntry, userEntry } from "../session/entry-fixtures.ts";

test("compactBoundaryOf parses preservedMessages and throws on a non-boundary", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const anchorId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid],
    anchorUuid: anchorId,
  });
  const parsed = compactBoundaryOf([u1, boundary][1]!);
  assert.deepEqual(parsed, {
    entryId: boundary.uuid,
    preservedMessages: { anchorUuid: anchorId, uuids: [u1.uuid] },
  });
  assert.throws(
    () => compactBoundaryOf([u1, boundary][0]!),
    /not a uuid-bearing compact_boundary/,
  );
});

test("compactBoundaryOf: absent preservedMessages normalizes to a wipe", () => {
  const sessionId = newSessionId();
  const wipeBoundaryEntry = boundaryEntry({
    sessionId,
    compactMetadata: { trigger: "auto" },
  });
  assert.deepEqual(compactBoundaryOf([wipeBoundaryEntry][0]!), {
    entryId: wipeBoundaryEntry.uuid,
    preservedMessages: { anchorUuid: wipeBoundaryEntry.uuid, uuids: [] },
  });
  // Legacy segment-only metadata normalizes the same way.
  const segmentOnly = {
    ...boundaryEntry({ sessionId, compactMetadata: { trigger: "auto" } }),
    compactMetadata: { preservedSegment: { startUuid: newEntryId() } },
  };
  assert.deepEqual(compactBoundaryOf([segmentOnly][0]!), {
    entryId: segmentOnly.uuid,
    preservedMessages: { anchorUuid: segmentOnly.uuid, uuids: [] },
  });
});

test("compactBoundaryOf: present-but-malformed preservedMessages throws", () => {
  const sessionId = newSessionId();
  const noUuidsArray = {
    ...boundaryEntry({ sessionId, compactMetadata: { trigger: "auto" } }),
    compactMetadata: { preservedMessages: { anchorUuid: newEntryId() } },
  };
  assert.throws(
    () => compactBoundaryOf([noUuidsArray][0]!),
    /malformed preservedMessages/,
  );
  const noAnchor = {
    ...boundaryEntry({ sessionId, compactMetadata: { trigger: "auto" } }),
    compactMetadata: { preservedMessages: { uuids: [newEntryId()] } },
  };
  assert.throws(
    () => compactBoundaryOf([noAnchor][0]!),
    /malformed preservedMessages/,
  );
});

test("invalidRelinkReason: missing uuid, duplicate (fail-closed divergence, p14; see file comment), valid otherwise", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const fileUuids = new Set([u1.uuid]);
  const validBoundary = compactBoundaryOf(
    [boundaryEntry({ sessionId, preservedUuids: [u1.uuid] })][0]!,
  );
  assert.equal(invalidRelinkReason(fileUuids, validBoundary), undefined);
  const missingEntryBoundary = compactBoundaryOf(
    [boundaryEntry({ sessionId, preservedUuids: [u1.uuid, newEntryId()] })][0]!,
  );
  assert.match(
    invalidRelinkReason(fileUuids, missingEntryBoundary)!,
    /names no earlier entry/,
  );
  const duplicateEntryBoundary = compactBoundaryOf(
    [boundaryEntry({ sessionId, preservedUuids: [u1.uuid, u1.uuid] })][0]!,
  );
  assert.match(
    invalidRelinkReason(fileUuids, duplicateEntryBoundary)!,
    /duplicated uuid/,
  );
  // Deliberate divergence (like the duplicate rejection): an anchor among
  // the preserved uuids makes the binary's sequential passes self-parent
  // the chain, so the shape is rejected instead.
  const anchorInListBoundary = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        preservedUuids: [u1.uuid],
        anchorUuid: u1.uuid,
      }),
    ][0]!,
  );
  assert.match(
    invalidRelinkReason(fileUuids, anchorInListBoundary)!,
    /anchorUuid appears/,
  );
  // Only entries written before the boundary count (deliberate fail-closed
  // divergence; see Edge cases in docs/specs/session-tree.md).
  assert.match(
    invalidRelinkReason(new Set(), validBoundary)!,
    /names no earlier entry/,
  );
});

test("effectiveParent: the anchor-child rule, uuids[0] exempt", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const u2 = userEntry({ parentUuid: u1.uuid, sessionId });
  const anchorId = newEntryId();
  const boundary = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        preservedUuids: [u1.uuid, u2.uuid],
        anchorUuid: anchorId,
      }),
    ][0]!,
  );
  const anchorChild = userEntry({ parentUuid: anchorId, sessionId });
  assert.deepEqual(effectiveParent(boundary, anchorChild), {
    entryId: u2.uuid,
    viaBoundary: boundary.entryId,
  });
  // No relink in effect: the raw parent, always.
  assert.deepEqual(effectiveParent(undefined, anchorChild), {
    entryId: anchorId,
  });
  // uuids[0] keeps its raw parent even when it points at the anchor.
  assert.deepEqual(effectiveParent(boundary, { ...u1, parentUuid: anchorId }), {
    entryId: anchorId,
  });
  // A raw parent among the preserved uuids is its relinked occurrence.
  assert.deepEqual(effectiveParent(boundary, u2), {
    entryId: u1.uuid,
    viaBoundary: boundary.entryId,
  });
});

test("effectiveParent: a compact_boundary entry hangs off its logicalParentUuid", () => {
  const sessionId = newSessionId();
  const tipId = newEntryId();
  const entry = boundaryEntry({
    sessionId,
    preservedUuids: [],
    logicalParentUuid: tipId,
  });
  assert.deepEqual(effectiveParent(undefined, entry), { entryId: tipId });
  // A raw parent, when present, wins over the logical anchor.
  const rawParentId = newEntryId();
  assert.deepEqual(
    effectiveParent(undefined, { ...entry, parentUuid: rawParentId }),
    { entryId: rawParentId },
  );
  // Non-boundary entries never use logicalParentUuid.
  const user = { ...userEntry({ sessionId }), logicalParentUuid: tipId };
  assert.equal(effectiveParent(undefined, user), undefined);
});

test("parentOfPreserved: the chain-rewrite rule", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const u2 = userEntry({ parentUuid: u1.uuid, sessionId });
  const anchorId = newEntryId();
  const boundary = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        preservedUuids: [u1.uuid, u2.uuid],
        anchorUuid: anchorId,
      }),
    ][0]!,
  );
  assert.deepEqual(parentOfPreserved(boundary, 0), { entryId: anchorId });
  assert.deepEqual(parentOfPreserved(boundary, 1), {
    entryId: u1.uuid,
    viaBoundary: boundary.entryId,
  });
  assert.throws(() => parentOfPreserved(boundary, 2), /no preserved uuid/);
});
