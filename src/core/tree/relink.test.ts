/**
 * The relink rules, transliterated from the decompiled loader transform
 * recorded in docs/specs/session-tree.md "Ground truth"; probe ids (e.g.
 * p14) cite docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import { newEntryId, newSessionId, type EntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bareBoundaryEntry,
  boundaryEntry,
  userEntry,
} from "./chained-entry-fixtures.ts";
import {
  compactBoundaryOf,
  effectiveParent,
  invalidRelinkReason,
  parentOfPreserved,
} from "./relink.ts";

const entryId = (): EntryId => newEntryId();

test("compactBoundaryOf parses preservedMessages and throws on a non-boundary", () => {
  const sessionId = newSessionId();
  const u1 = userEntry(null, sessionId);
  const anchor = entryId();
  const boundary = boundaryEntry({
    sessionId,
    uuids: [u1.uuid],
    anchor,
  });
  const parsed = compactBoundaryOf([u1, boundary][1]!);
  assert.deepEqual(parsed, {
    entryId: boundary.uuid,
    preservedMessages: { anchorUuid: anchor, uuids: [u1.uuid] },
  });
  assert.throws(
    () => compactBoundaryOf([u1, boundary][0]!),
    /not a uuid-bearing compact_boundary/,
  );
});

test("compactBoundaryOf: absent preservedMessages normalizes to a wipe", () => {
  const sessionId = newSessionId();
  const bare = bareBoundaryEntry(sessionId);
  assert.deepEqual(compactBoundaryOf([bare][0]!), {
    entryId: bare.uuid,
    preservedMessages: { anchorUuid: bare.uuid, uuids: [] },
  });
  // Legacy segment-only metadata normalizes the same way.
  const segmentOnly = {
    ...bareBoundaryEntry(sessionId),
    compactMetadata: { preservedSegment: { startUuid: entryId() } },
  };
  assert.deepEqual(compactBoundaryOf([segmentOnly][0]!), {
    entryId: segmentOnly.uuid,
    preservedMessages: { anchorUuid: segmentOnly.uuid, uuids: [] },
  });
});

test("compactBoundaryOf: present-but-malformed preservedMessages throws", () => {
  const sessionId = newSessionId();
  const noUuidsArray = {
    ...bareBoundaryEntry(sessionId),
    compactMetadata: { preservedMessages: { anchorUuid: entryId() } },
  };
  assert.throws(
    () => compactBoundaryOf([noUuidsArray][0]!),
    /malformed preservedMessages/,
  );
  const noAnchor = {
    ...bareBoundaryEntry(sessionId),
    compactMetadata: { preservedMessages: { uuids: [entryId()] } },
  };
  assert.throws(
    () => compactBoundaryOf([noAnchor][0]!),
    /malformed preservedMessages/,
  );
});

test("invalidRelinkReason: missing uuid, duplicate (fail-closed divergence, p14; see file comment), valid otherwise", () => {
  const sessionId = newSessionId();
  const u1 = userEntry(null, sessionId);
  const fileUuids = new Set([u1.uuid]);
  const valid = compactBoundaryOf(
    [boundaryEntry({ sessionId, uuids: [u1.uuid], anchor: "own" })][0]!,
  );
  assert.equal(invalidRelinkReason(fileUuids, valid), undefined);
  const missing = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        uuids: [u1.uuid, entryId()],
        anchor: "own",
      }),
    ][0]!,
  );
  assert.match(
    invalidRelinkReason(fileUuids, missing)!,
    /names no earlier entry/,
  );
  const duplicated = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        uuids: [u1.uuid, u1.uuid],
        anchor: "own",
      }),
    ][0]!,
  );
  assert.match(invalidRelinkReason(fileUuids, duplicated)!, /duplicated uuid/);
  // Deliberate divergence (like the duplicate rejection): an anchor among
  // the preserved uuids makes the binary's sequential passes self-parent
  // the chain, so the shape is rejected instead.
  const anchorInList = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        uuids: [u1.uuid],
        anchor: u1.uuid,
      }),
    ][0]!,
  );
  assert.match(
    invalidRelinkReason(fileUuids, anchorInList)!,
    /anchorUuid appears/,
  );
  // Only entries written before the boundary count (deliberate fail-closed
  // divergence; see Edge cases in docs/specs/session-tree.md).
  assert.match(
    invalidRelinkReason(new Set(), valid)!,
    /names no earlier entry/,
  );
});

test("effectiveParent: the anchor-child rule, uuids[0] exempt", () => {
  const sessionId = newSessionId();
  const u1 = userEntry(null, sessionId);
  const u2 = userEntry(u1.uuid, sessionId);
  const anchor = entryId();
  const boundary = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        uuids: [u1.uuid, u2.uuid],
        anchor,
      }),
    ][0]!,
  );
  const anchorChild = userEntry(anchor, sessionId);
  assert.deepEqual(effectiveParent(boundary, anchorChild), {
    entryId: u2.uuid,
    viaBoundary: boundary.entryId,
  });
  // No relink in effect: the raw parent, always.
  assert.deepEqual(effectiveParent(undefined, anchorChild), {
    entryId: anchor,
  });
  // uuids[0] keeps its raw parent even when it points at the anchor.
  assert.deepEqual(effectiveParent(boundary, { ...u1, parentUuid: anchor }), {
    entryId: anchor,
  });
  // A raw parent among the preserved uuids is its relinked occurrence.
  assert.deepEqual(effectiveParent(boundary, u2), {
    entryId: u1.uuid,
    viaBoundary: boundary.entryId,
  });
});

test("effectiveParent: a compact_boundary entry hangs off its logicalParentUuid", () => {
  const sessionId = newSessionId();
  const tip = entryId();
  const entry = boundaryEntry({
    sessionId,
    uuids: [],
    anchor: "own",
    logicalParentUuid: tip,
  });
  assert.deepEqual(effectiveParent(undefined, entry), { entryId: tip });
  // A raw parent, when present, wins over the logical anchor.
  const rawParent = entryId();
  assert.deepEqual(
    effectiveParent(undefined, { ...entry, parentUuid: rawParent }),
    { entryId: rawParent },
  );
  // Non-boundary entries never use logicalParentUuid.
  const user = { ...userEntry(null, sessionId), logicalParentUuid: tip };
  assert.equal(effectiveParent(undefined, user), undefined);
});

test("parentOfPreserved: the chain-rewrite rule", () => {
  const sessionId = newSessionId();
  const u1 = userEntry(null, sessionId);
  const u2 = userEntry(u1.uuid, sessionId);
  const anchor = entryId();
  const boundary = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId,
        uuids: [u1.uuid, u2.uuid],
        anchor,
      }),
    ][0]!,
  );
  assert.deepEqual(parentOfPreserved(boundary, 0), { entryId: anchor });
  assert.deepEqual(parentOfPreserved(boundary, 1), {
    entryId: u1.uuid,
    viaBoundary: boundary.entryId,
  });
  assert.throws(() => parentOfPreserved(boundary, 2), /no preserved uuid/);
});
