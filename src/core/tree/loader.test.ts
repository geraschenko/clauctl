/**
 * The relink rules, transliterated from the decompiled loader transform
 * recorded in docs/specs/session-tree.md "Ground truth"; probe ids (e.g.
 * p14) cite docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import assert from "node:assert/strict";
import { randomUUID, type UUID } from "node:crypto";
import { test } from "node:test";
import {
  bareBoundaryEntry,
  boundaryEntry,
  userEntry,
} from "./session-entry-fixtures.ts";
import {
  compactBoundaryOf,
  effectiveParent,
  invalidRelinkReason,
  parentOfPreserved,
} from "./loader.ts";

const uuid = (): UUID => randomUUID();

test("compactBoundaryOf parses preservedMessages and throws on a non-boundary", () => {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const anchor = uuid();
  const boundary = boundaryEntry({ sessionId: sid, uuids: [u1.uuid], anchor });
  const parsed = compactBoundaryOf([u1, boundary][1]!);
  assert.deepEqual(parsed, {
    uuid: boundary.uuid,
    preservedMessages: { anchorUuid: anchor, uuids: [u1.uuid] },
  });
  assert.throws(
    () => compactBoundaryOf([u1, boundary][0]!),
    /not a uuid-bearing compact_boundary/,
  );
});

test("compactBoundaryOf: absent preservedMessages normalizes to a wipe", () => {
  const sid = uuid();
  const bare = bareBoundaryEntry(sid);
  assert.deepEqual(compactBoundaryOf([bare][0]!), {
    uuid: bare.uuid,
    preservedMessages: { anchorUuid: bare.uuid, uuids: [] },
  });
  // Legacy segment-only metadata normalizes the same way.
  const segmentOnly = {
    ...bareBoundaryEntry(sid),
    compactMetadata: { preservedSegment: { startUuid: uuid() } },
  };
  assert.deepEqual(compactBoundaryOf([segmentOnly][0]!), {
    uuid: segmentOnly.uuid,
    preservedMessages: { anchorUuid: segmentOnly.uuid, uuids: [] },
  });
});

test("compactBoundaryOf: present-but-malformed preservedMessages throws", () => {
  const sid = uuid();
  const noUuidsArray = {
    ...bareBoundaryEntry(sid),
    compactMetadata: { preservedMessages: { anchorUuid: uuid() } },
  };
  assert.throws(
    () => compactBoundaryOf([noUuidsArray][0]!),
    /malformed preservedMessages/,
  );
  const noAnchor = {
    ...bareBoundaryEntry(sid),
    compactMetadata: { preservedMessages: { uuids: [uuid()] } },
  };
  assert.throws(
    () => compactBoundaryOf([noAnchor][0]!),
    /malformed preservedMessages/,
  );
});

test("invalidRelinkReason: missing uuid, duplicate (fail-closed divergence, p14; see file comment), valid otherwise", () => {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const fileUuids = new Set([u1.uuid]);
  const valid = compactBoundaryOf(
    [boundaryEntry({ sessionId: sid, uuids: [u1.uuid], anchor: "own" })][0]!,
  );
  assert.equal(invalidRelinkReason(fileUuids, valid), undefined);
  const missing = compactBoundaryOf(
    [
      boundaryEntry({
        sessionId: sid,
        uuids: [u1.uuid, uuid()],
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
        sessionId: sid,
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
        sessionId: sid,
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
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const u2 = userEntry(u1.uuid, sid);
  const anchor = uuid();
  const boundary = compactBoundaryOf(
    [boundaryEntry({ sessionId: sid, uuids: [u1.uuid, u2.uuid], anchor })][0]!,
  );
  const anchorChild = userEntry(anchor, sid);
  assert.deepEqual(effectiveParent(boundary, anchorChild), {
    uuid: u2.uuid,
    viaBoundary: boundary.uuid,
  });
  // No relink in effect: the raw parent, always.
  assert.deepEqual(effectiveParent(undefined, anchorChild), { uuid: anchor });
  // uuids[0] keeps its raw parent even when it points at the anchor.
  assert.deepEqual(effectiveParent(boundary, { ...u1, parentUuid: anchor }), {
    uuid: anchor,
  });
  // A raw parent among the preserved uuids is its relinked occurrence.
  assert.deepEqual(effectiveParent(boundary, u2), {
    uuid: u1.uuid,
    viaBoundary: boundary.uuid,
  });
});

test("effectiveParent: a compact_boundary entry hangs off its logicalParentUuid", () => {
  const sid = uuid();
  const tip = uuid();
  const entry = boundaryEntry({
    sessionId: sid,
    uuids: [],
    anchor: "own",
    logicalParentUuid: tip,
  });
  assert.deepEqual(effectiveParent(undefined, entry), { uuid: tip });
  // A raw parent, when present, wins over the logical anchor.
  const rawParent = uuid();
  assert.deepEqual(
    effectiveParent(undefined, { ...entry, parentUuid: rawParent }),
    { uuid: rawParent },
  );
  // Non-boundary entries never use logicalParentUuid.
  const user = { ...userEntry(null, sid), logicalParentUuid: tip };
  assert.equal(effectiveParent(undefined, user), undefined);
});

test("parentOfPreserved: the chain-rewrite rule", () => {
  const sid = uuid();
  const u1 = userEntry(null, sid);
  const u2 = userEntry(u1.uuid, sid);
  const anchor = uuid();
  const boundary = compactBoundaryOf(
    [boundaryEntry({ sessionId: sid, uuids: [u1.uuid, u2.uuid], anchor })][0]!,
  );
  assert.deepEqual(parentOfPreserved(boundary, 0), { uuid: anchor });
  assert.deepEqual(parentOfPreserved(boundary, 1), {
    uuid: u1.uuid,
    viaBoundary: boundary.uuid,
  });
  assert.throws(() => parentOfPreserved(boundary, 2), /no preserved uuid/);
});
