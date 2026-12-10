/**
 * The claude CLI loader's boundary relink: how a compact_boundary
 * re-parents the entries it preserves. This is stage 1 of the load
 * pipeline that "The load pipeline" in
 * docs/derisk/compact-boundary-injection/FINDINGS.md specifies; probe ids
 * in comments (e.g. P10, p14) cite that file. The rules were checked
 * against the CLI 2.1.337 source, the last readable version
 * (docs/derisk/loader-oracle/FINDINGS.md). Not modeled, since no writer this module meets produces
 * them: the segment-walk fallback for boundaries without
 * preservedMessages, and the flag-gated rewind checkpoints.
 * This module owns every relink rule: buildTree, the display transform and
 * the loader reproduction (src/loader-oracle/loaded-context.ts) call in here
 * rather than restating any of them.
 */

import type { UUID } from "node:crypto";
import { asEntryId, type EntryId } from "../ids.ts";
import type { SessionEntry } from "../session/file.ts";
import type { TreeNodeRef, TreeNodeStr } from "./nodes.ts";

/** A compact_boundary entry's relink instruction, mirroring the jsonl
 *  field names. Validity is a separate question (invalidRelinkReason) —
 *  parsing and validation are distinct in the binary too. */
export interface CompactBoundary {
  entryId: EntryId;
  preservedMessages: { anchorUuid: EntryId; uuids: EntryId[] };
}

/** Parse a boundary entry. Precondition: `entry` is a uuid-bearing
 *  compact_boundary — throws otherwise (caller bug, not file corruption).
 *  Absent preservedMessages ("unset when compaction summarizes everything"
 *  per the SDK; also legacy segment-only boundaries) normalizes to the
 *  equivalent wipe `{anchorUuid: boundary, uuids: []}` — nothing
 *  pre-boundary survives either way (see Edge cases in
 *  docs/specs/session-tree.md for the divergence this creates).
 *  Present-but-malformed metadata throws: that is file corruption, not a
 *  shape any producer writes. */
export function compactBoundaryOf(entry: SessionEntry): CompactBoundary {
  if (entry.subtype !== "compact_boundary" || entry.uuid === undefined) {
    throw new Error(
      `compactBoundaryOf: ${entry.uuid ?? "<no uuid>"} is not a uuid-bearing compact_boundary`,
    );
  }
  const metadata = entry.compactMetadata as
    { preservedMessages?: { anchorUuid?: UUID; uuids?: UUID[] } } | undefined;
  const preserved = metadata?.preservedMessages;
  if (preserved === undefined) {
    return {
      entryId: entry.uuid,
      preservedMessages: { anchorUuid: entry.uuid, uuids: [] },
    };
  }
  if (!Array.isArray(preserved.uuids) || preserved.anchorUuid === undefined) {
    throw new Error(
      `compactBoundaryOf: boundary ${entry.uuid} has malformed preservedMessages`,
    );
  }
  return {
    entryId: entry.uuid,
    preservedMessages: {
      anchorUuid: asEntryId(preserved.anchorUuid),
      uuids: preserved.uuids.map((uuid) => asEntryId(uuid)),
    },
  };
}

/** The reason this boundary's relink must not apply, or undefined when it
 *  is valid. `precedingUuids` holds the entries written before the
 *  boundary: a preserved uuid naming anything else is rejected (a
 *  deliberate fail-closed divergence — the binary validates against the
 *  whole file; see Edge cases in docs/specs/session-tree.md). */
export function invalidRelinkReason(
  precedingUuids: Pick<ReadonlySet<TreeNodeStr>, "has">,
  boundary: CompactBoundary,
): string | undefined {
  const preserved = boundary.preservedMessages;
  if (new Set(preserved.uuids).size !== preserved.uuids.length) {
    // Deliberate fail-closed divergence: the binary rewrites a duplicated
    // preserved list unchecked over a uuid-keyed map, so the repeat clobbers
    // its earlier reparenting — the prefix before the duplicate's
    // second-to-last occurrence is functionally deleted and the remainder keeps
    // a parent cycle (p14: the summary vanished from the wire; see file
    // comment). A duplicate can never mean "this message twice", so rejecting
    // loses nothing.
    return "duplicated uuid in preservedMessages.uuids";
  }
  if (preserved.uuids.includes(preserved.anchorUuid)) {
    // Deliberate divergence: the binary's sequential passes self-parent the
    // chain on this shape; rejecting it is also what makes our
    // raw-parents-then-override rule order equivalent to the binary's
    // wherever the relink applies.
    return "anchorUuid appears in preservedMessages.uuids";
  }
  const unknownEntryId = preserved.uuids.find(
    (entryId) => !precedingUuids.has(entryId),
  );
  if (unknownEntryId !== undefined) {
    return `preserved uuid ${unknownEntryId} names no earlier entry`;
  }
  return undefined;
}

/** Loader parent of `entry` under `boundary`'s relink (undefined = no
 *  relink in effect). A parent among the preserved uuids is that uuid's
 *  relinked occurrence (viaBoundary set). A compact_boundary entry with no
 *  raw parent hangs off its logicalParentUuid — where the boundary event
 *  happened. The anchor-child rule is written ONLY here: a child of the
 *  anchor lands on the preserved tail; uuids[0] is exempt (its parent is
 *  parentOfPreserved's business — in the binary the chain rewrite has
 *  already run when the anchor-child pass looks, so it never matches). */
export function effectiveParent(
  boundary: CompactBoundary | undefined,
  entry: SessionEntry,
): TreeNodeRef | undefined {
  const rawParent =
    entry.parentUuid ??
    (entry.subtype === "compact_boundary"
      ? entry.logicalParentUuid
      : undefined) ??
    undefined;
  if (rawParent === undefined) {
    return undefined;
  }
  const preserved = boundary?.preservedMessages;
  if (
    preserved !== undefined &&
    preserved.uuids.length > 0 &&
    rawParent === preserved.anchorUuid &&
    entry.uuid !== preserved.uuids[0]
  ) {
    return { entryId: preserved.uuids.at(-1)!, viaBoundary: boundary!.entryId };
  }
  if (preserved !== undefined && preserved.uuids.includes(rawParent)) {
    return { entryId: rawParent, viaBoundary: boundary!.entryId };
  }
  return { entryId: rawParent };
}

/** Parent ref of uuids[index] inside the relinked chain: uuids[0] hangs off
 *  the anchor (a bare ref — the anchor is not itself in uuids), later entries
 *  chain onto their predecessor's relinked occurrence. Throws on an
 *  out-of-range index (caller bug). */
export function parentOfPreserved(
  boundary: CompactBoundary,
  index: number,
): TreeNodeRef {
  const preserved = boundary.preservedMessages;
  if (index < 0 || index >= preserved.uuids.length) {
    throw new Error(
      `parentOfPreserved: boundary ${boundary.entryId} has no preserved uuid at index ${index}`,
    );
  }
  return index === 0
    ? { entryId: preserved.anchorUuid }
    : { entryId: preserved.uuids[index - 1]!, viaBoundary: boundary.entryId };
}
