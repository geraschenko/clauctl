/**
 * A faithful reproduction of the claude CLI's session loader: what the next
 * appended message sees after a resume. It is the oracle that verifies the
 * context tree (context-check.ts, scripts/check-context-at.ts) and is
 * never used for product decisions. It mirrors the binary, whole-file maps
 * and all, rather than being designed for incremental use.
 *
 * Stages: 1 boundary relink + cut (the relink rules live in
 * core/tree/relink.ts, shared with the tree builders), 2 root-to-leaf
 * walk, 3 parallel-tool-group expansion, 4 resume sanitization. Stage 5,
 * wire normalization, happens per request inside the CLI and is out of
 * scope. "The load pipeline" in
 * docs/derisk/compact-boundary-injection/FINDINGS.md specifies the stages
 * as read from the CLI 2.1.332 binary, which this file matches; probe ids
 * in comments (e.g. P10, p14, p20-kill1) cite the same file.
 *
 * Not modeled, since no writer this module meets produces them: the
 * segment-walk fallback for boundaries without preservedMessages, and the
 * flag-gated rewind checkpoints.
 *
 * The wire behavior is pinned by the probe suite
 * (tests/sdk/compact-boundary-suite.test.ts) and
 * tests/sdk/api-context.test.ts.
 */

import type { UUID } from "node:crypto";
import { asEntryId, type EntryId } from "../core/ids.ts";
import type { SessionEntry } from "../core/session/file.ts";
import {
  apiMessageIdOf,
  entryContentBlocks,
  isTailEntry,
  isThinkingOnlyEntry,
  isToolCallEntry,
  isToolResultEntry,
  opensTurn,
  toolCallIdsOf,
  toolResultIdsOf,
} from "../core/session/entry-predicates.ts";
import {
  appendToIndex,
  apiMessageIndex,
} from "../core/tree/api-message-index.ts";
import {
  compactBoundaryOf,
  effectiveParent,
  invalidRelinkReason,
  parentOfPreserved,
} from "../core/tree/relink.ts";
import { type OnInvalid } from "../core/tree/build-tree.ts";
import type { TreeNodeRef } from "../core/tree/nodes.ts";

/** A row that extends a group's on-chain span past its last on-chain
 *  member: a same-id assistant, a result or meta user, or a tail entry. */
function continuesGroupSpan(
  entry: SessionEntry,
  apiMessageId: string,
): boolean {
  switch (entry.type) {
    case "assistant":
      return apiMessageIdOf(entry) === apiMessageId;
    case "user":
      return entry.isMeta === true || isToolResultEntry(entry);
    case undefined:
    default:
      return isTailEntry(entry);
  }
}

/** The tail chain starting at `start` under group row `groupRow`: tail
 *  entries on the group row's sidechain, each the only unloaded child of
 *  the previous one. Empty unless the whole chain is such entries down to
 *  a dead end — a loaded start, a non-tail entry or a fork drops it. */
function tailChainFrom(
  start: EntryId,
  groupRow: SessionEntry,
  childrenOf: ReadonlyMap<EntryId, EntryId[]>,
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
  loaded: ReadonlySet<EntryId>,
): EntryId[] {
  const chainEntryIds: EntryId[] = [];
  for (let current: EntryId | undefined = start; current !== undefined;) {
    const entry = byEntryId.get(current)!;
    if (
      loaded.has(current) ||
      entry.isSidechain !== groupRow.isSidechain ||
      !isTailEntry(entry)
    ) {
      return [];
    }
    chainEntryIds.push(current);
    const unloadedChildren: EntryId[] = (childrenOf.get(current) ?? []).filter(
      (child) => !loaded.has(child),
    );
    if (unloadedChildren.length > 1) {
      return [];
    }
    current = unloadedChildren[0];
  }
  return chainEntryIds;
}

/** Stage 3 of the load pipeline, mirroring the binary's parallel-group
 *  recovery exactly: for each API-message group with an on-chain member,
 *  recover its missing same-id assistant siblings, the missing tool_result
 *  children of its members and — when the group made a tool call — the
 *  tail chains (isTailEntry) hanging off its members and results, then
 *  interleave them by file index over the group's on-chain span (first
 *  on-chain member to the last, extended over continuesGroupSpan rows).
 *  On-chain refs keep their positions; a recovered entry enters as
 *  `refOf(uuid)`, its loaded occurrence (a preserved tail row the leaf climb
 *  cut off is relinked). byEntryId, in file order, is both the entry-payload store and the recovery
 *  universe — pass only entries that survived the relink + cut: an excluded
 *  pre-boundary sibling must NOT be recovered (p20-part1; see file
 *  comment). Precondition: chain is a root-first path, so its refs are
 *  unique. */
function expandParallelToolGroups(
  chain: TreeNodeRef[],
  byEntryId: Map<EntryId, SessionEntry>,
  refOf: (entryId: EntryId) => TreeNodeRef,
): TreeNodeRef[] {
  const { entriesByApiMessageId, resultsByCallEntryId } = apiMessageIndex([
    ...byEntryId.values(),
  ]);
  const fileIndexOf = new Map<EntryId, number>();
  const childrenOf = new Map<EntryId, EntryId[]>();
  for (const [entryId, entry] of byEntryId) {
    fileIndexOf.set(entryId, fileIndexOf.size);
    if (entry.parentUuid != null) {
      appendToIndex(childrenOf, entry.parentUuid, entryId);
    }
  }
  const byFileIndex = (a: EntryId, b: EntryId): number =>
    (fileIndexOf.get(a) ?? Number.MAX_SAFE_INTEGER) -
    (fileIndexOf.get(b) ?? Number.MAX_SAFE_INTEGER);
  const chainIndexOf = new Map(chain.map((ref, index) => [ref.entryId, index]));
  const loaded = new Set(chainIndexOf.keys());
  const seenGroups = new Set<string>();
  const splices: { start: number; end: number; recovered: EntryId[] }[] = [];
  for (const [index, ref] of chain.entries()) {
    const entry = byEntryId.get(ref.entryId);
    const apiMessageId =
      entry?.type === "assistant" ? apiMessageIdOf(entry) : undefined;
    if (apiMessageId === undefined || seenGroups.has(apiMessageId)) {
      continue;
    }
    seenGroups.add(apiMessageId);
    const members = entriesByApiMessageId.get(apiMessageId) ?? [ref.entryId];
    const groupRows = [
      ...members,
      ...members.flatMap((member) => resultsByCallEntryId.get(member) ?? []),
    ];
    const recovered = groupRows.filter((row) => !loaded.has(row));
    for (const row of recovered) {
      loaded.add(row);
    }
    if (members.some((member) => isToolCallEntry(byEntryId.get(member)!))) {
      for (const row of groupRows) {
        for (const child of childrenOf.get(row) ?? []) {
          for (const tail of tailChainFrom(
            child,
            byEntryId.get(row)!,
            childrenOf,
            byEntryId,
            loaded,
          )) {
            loaded.add(tail);
            recovered.push(tail);
          }
        }
      }
    }
    if (recovered.length === 0) {
      continue;
    }
    let end = index + 1;
    for (const member of members) {
      const memberIndex = chainIndexOf.get(member);
      if (memberIndex !== undefined && memberIndex >= end) {
        end = memberIndex + 1;
      }
    }
    while (
      end < chain.length &&
      continuesGroupSpan(byEntryId.get(chain[end]!.entryId)!, apiMessageId)
    ) {
      end++;
    }
    splices.push({ start: index, end, recovered: recovered.sort(byFileIndex) });
  }
  if (splices.length === 0) {
    return chain;
  }
  // Groups are visited in chain order, so splices are sorted by start.
  const merged: typeof splices = [];
  for (const splice of splices) {
    const previous = merged.at(-1);
    if (previous !== undefined && splice.start < previous.end) {
      previous.end = Math.max(previous.end, splice.end);
      previous.recovered = [...previous.recovered, ...splice.recovered].sort(
        byFileIndex,
      );
    } else {
      merged.push(splice);
    }
  }
  const expanded: TreeNodeRef[] = [];
  let copiedTo = 0;
  for (const { start, end, recovered } of merged) {
    expanded.push(...chain.slice(copiedTo, start + 1));
    let next = 0;
    for (let index = start + 1; index < end; index++) {
      const ref = chain[index]!;
      while (
        next < recovered.length &&
        byFileIndex(recovered[next]!, ref.entryId) < 0
      ) {
        expanded.push(refOf(recovered[next++]!));
      }
      expanded.push(ref);
    }
    expanded.push(...recovered.slice(next).map(refOf));
    copiedTo = end;
  }
  expanded.push(...chain.slice(copiedTo));
  return expanded;
}

/** Stage 4, resume sanitization, entry-level, in order: drop tool_use-only
 *  entries none of whose calls has a tool_result anywhere on the expanded
 *  chain (a turn cut off before later ones, p20-kill1-later; see file
 *  comment) — except in the chain's last API response when no turn opener
 *  follows it (an interrupted trailing turn, whatever system or in-turn
 *  user rows trail it): its unanswered calls stay, the CLI healing each
 *  with a synthetic error result (p20-kill0, p20-kill1; a wire-level
 *  message, not a file entry, so the presented context holds one more
 *  message than the chain); then drop groups reduced to thinking-only
 *  entries (p19; see file comment). Entry-granularity approximation: a
 *  mixed text + dead-tool_use entry is kept whole where the CLI drops just
 *  the dead block (not a shape the CLI writes — one block per assistant
 *  entry). */
function sanitizeForResume(
  chain: TreeNodeRef[],
  byEntryId: Map<EntryId, SessionEntry>,
): TreeNodeRef[] {
  const groupOf = (entry: SessionEntry, entryId: EntryId): string =>
    apiMessageIdOf(entry) ?? entryId;
  const resolvedCallIds = new Set<string>();
  /** The last API response's group while no turn opener follows it. */
  let healedGroup: string | undefined;
  for (const ref of chain) {
    const entry = byEntryId.get(ref.entryId);
    if (entry === undefined) {
      continue;
    }
    if (entry.type === "assistant") {
      healedGroup = groupOf(entry, ref.entryId);
    } else if (opensTurn(entry)) {
      healedGroup = undefined;
    }
    for (const callId of toolResultIdsOf(entry)) {
      resolvedCallIds.add(callId);
    }
  }
  const isDeadCall = (entry: SessionEntry, entryId: EntryId): boolean => {
    if (entry.type !== "assistant") {
      return false;
    }
    const blocks = entryContentBlocks(entry);
    return (
      blocks.length > 0 &&
      blocks.every((block) => block.type === "tool_use") &&
      !toolCallIdsOf(entry).some((callId) => resolvedCallIds.has(callId)) &&
      groupOf(entry, entryId) !== healedGroup
    );
  };
  /** Remaining assistant members per API message id (id-less assistants
   *  are their own singleton group), collected while filtering. */
  const groupMembers = new Map<string, EntryId[]>();
  const afterCallDrop: TreeNodeRef[] = [];
  for (const ref of chain) {
    const entry = byEntryId.get(ref.entryId);
    if (entry !== undefined && isDeadCall(entry, ref.entryId)) {
      continue;
    }
    if (entry?.type === "assistant") {
      appendToIndex(groupMembers, groupOf(entry, ref.entryId), ref.entryId);
    }
    afterCallDrop.push(ref);
  }
  const dropped = new Set<EntryId>();
  for (const members of groupMembers.values()) {
    if (
      members.every((member) => isThinkingOnlyEntry(byEntryId.get(member)!))
    ) {
      for (const member of members) {
        dropped.add(member);
      }
    }
  }
  return afterCallDrop.filter((ref) => !dropped.has(ref.entryId));
}

/** Our best estimate of the context the NEXT appended message will see:
 *  the loader transform of the current file — the last boundary's relink
 *  and cut, leaf selection, then the parent walk from the leaf. A trailing
 *  boundary is honored even though the binary applies it only on the next
 *  load, because that next load is exactly what the next appended message
 *  gets. Models stages 1–4 of the load pipeline: relink + cut, leaf walk,
 *  parallel-group expansion, resume sanitization. Stage 5 (wire
 *  normalization: adjacent-user merge, same-id regrouping, cross-model
 *  thinking strip) is out of scope — it reshapes API messages, not which
 *  entries are present. An element carries viaBoundary iff
 *  its uuid is among the boundary's preserved uuids. Duplicated raw uuids
 *  are last-wins, matching the loader's uuid-keyed map (legal re-persisted
 *  copies; see Edge cases in docs/specs/session-tree.md). */
export function loadedContext(
  entries: SessionEntry[],
  onInvalid: OnInvalid,
): TreeNodeRef[] {
  const byEntryId = new Map<EntryId, SessionEntry>();
  const firstIndexOf = new Map<EntryId, number>();
  const lastIndexOf = new Map<EntryId, number>();
  for (const [index, entry] of entries.entries()) {
    if (entry.uuid !== undefined) {
      byEntryId.set(entry.uuid, entry);
      if (!firstIndexOf.has(entry.uuid)) {
        firstIndexOf.set(entry.uuid, index);
      }
      lastIndexOf.set(entry.uuid, index);
    }
  }

  const cutIndex = entries.findLastIndex(
    (entry) => entry.subtype === "compact_boundary" && entry.uuid !== undefined,
  );
  let boundary =
    cutIndex === -1 ? undefined : compactBoundaryOf(entries[cutIndex]!);
  if (boundary !== undefined) {
    // The walk treats boundaries as chain ends because the CLI writes them
    // with a null parentUuid (their placement is logicalParentUuid, a
    // tree-domain concern). A raw parent here means the producer changed
    // and the relink model needs re-deriving against the new binary.
    if (entries[cutIndex]!.parentUuid != null) {
      onInvalid(
        `boundary ${boundary.entryId} has a raw parentUuid — unexpected producer behavior; the loaded context may be wrong`,
      );
    }
    const invalidReason = invalidRelinkReason(
      {
        has: (uuid) =>
          (firstIndexOf.get(asEntryId(uuid as UUID)) ?? Infinity) < cutIndex,
      },
      boundary,
    );
    if (invalidReason !== undefined) {
      // Deliberate divergence (see Edge cases in docs/specs/session-tree.md):
      // the binary aborts the whole transform and loads raw parents,
      // resurrecting pre-boundary context; we treat the boundary as a full
      // wipe instead — the safe direction for a corrupt file.
      onInvalid(
        `boundary ${boundary.entryId}: invalid preservedMessages (${invalidReason}) — treating the boundary as a full context wipe`,
      );
      boundary = {
        entryId: boundary.entryId,
        preservedMessages: { anchorUuid: boundary.entryId, uuids: [] },
      };
    }
  }
  const preservedUuids = boundary?.preservedMessages.uuids ?? [];
  const preservedIndex = new Map(
    preservedUuids.map((preservedUuid, index) => [preservedUuid, index]),
  );
  /** The tip of the relinked chain — the anchor itself when nothing was
   *  preserved (a wipe's anchor is the boundary, so the chain is empty). */
  const preservedTail: TreeNodeRef | undefined =
    boundary === undefined
      ? undefined
      : preservedUuids.length > 0
        ? { entryId: preservedUuids.at(-1)!, viaBoundary: boundary.entryId }
        : { entryId: boundary.preservedMessages.anchorUuid };

  /** Cut away by the boundary: last occurrence before it and not preserved. */
  const deleted = (entryId: EntryId): boolean => {
    const lastIndex = lastIndexOf.get(entryId);
    return (
      lastIndex !== undefined &&
      lastIndex < cutIndex &&
      !preservedIndex.has(entryId)
    );
  };

  /** A ref's loaded occurrence: relinked when its uuid is preserved. */
  const refOf = (entryId: EntryId): TreeNodeRef =>
    preservedIndex.has(entryId)
      ? { entryId, viaBoundary: boundary!.entryId }
      : { entryId };

  /** The transformed relation (ref.entryId must exist in byEntryId). Boundaries
   *  end chains: their logical anchoring is tree-domain placement, not a
   *  loaded edge. */
  const parentOf = (ref: TreeNodeRef): TreeNodeRef | undefined => {
    const entry = byEntryId.get(ref.entryId)!;
    if (entry.subtype === "compact_boundary") {
      return undefined;
    }
    const index = preservedIndex.get(ref.entryId);
    if (index !== undefined) {
      return parentOfPreserved(boundary!, index);
    }
    const parent = effectiveParent(boundary, entry);
    if (
      parent !== undefined &&
      deleted(parent.entryId) &&
      (entry.type === "user" || entry.type === "assistant")
    ) {
      // A surviving turn whose parent was cut is attached to the preserved
      // tail — natively, a turn answering a prompt that was queued during
      // compaction and written just before the boundary (FINDINGS §1).
      return preservedTail;
    }
    return parent;
  };

  // One walk from the last surviving entry: climb silently to the nearest
  // user/assistant (trailing system entries are not context), then append
  // every entry until a boundary ends the chain. Reaching the boundary
  // (the file ends at it) or its anchor (the file ends at an up_to
  // summary, whose preserved uuids are PRESENTED after it) before
  // appending starts means the relinked chain's tail is the loaded tip —
  // redirect there. At most once: the appended chain legitimately returns
  // to the anchor (up_to appends the summary after the preserved uuids),
  // so the cycle guard restarts at the redirect and the redirect must not
  // re-fire.
  const chain: TreeNodeRef[] = [];
  // Cycle guard: raw parentUuid pointers are unvalidated, so a corrupt
  // file can loop the walk.
  let visitedEntryIds = new Set<EntryId>();
  let isAppending = false;
  let hasRedirected = false;
  const lastSurviving = entries.findLast(
    (entry) => entry.uuid !== undefined && !deleted(entry.uuid),
  )?.uuid;
  let current = lastSurviving === undefined ? undefined : refOf(lastSurviving);
  while (current !== undefined) {
    if (visitedEntryIds.has(current.entryId)) {
      onInvalid(
        `loadedContext walk revisited ${current.entryId} — parent cycle in the session file; stopping`,
      );
      break;
    }
    visitedEntryIds.add(current.entryId);
    const entry = byEntryId.get(current.entryId);
    if (entry === undefined || deleted(current.entryId)) {
      // Known divergence from the 2.1.332 binary (corrupted files only):
      // its resume chain builder repairs a parent pointer that names no
      // file entry, or one the walk already visited, by splicing to the
      // nearest earlier unvisited entry within 5s with matching
      // isSidechain (telemetry tengu_chain_timestamp_fallback). We end the
      // walk instead, here and at the revisit check above. No known
      // producer writes dangling or cyclic parents, so this only differs
      // on corrupt or hand-edited files.
      break;
    }
    if (
      !isAppending &&
      !hasRedirected &&
      (entry.subtype === "compact_boundary" ||
        current.entryId === boundary?.preservedMessages.anchorUuid)
    ) {
      if (preservedUuids.length === 0) {
        break; // a wipe: nothing survives the boundary
      }
      hasRedirected = true;
      current = preservedTail;
      visitedEntryIds = new Set();
      continue;
    }
    if (entry.subtype === "compact_boundary") {
      break;
    }
    if (entry.type === "user" || entry.type === "assistant") {
      isAppending = true;
    }
    if (isAppending) {
      chain.push(current);
    }
    current = parentOf(current);
  }
  chain.reverse();
  // Stages 3 + 4 over the entries that survived the cut: an entry a
  // boundary cut away must be neither recovered nor consulted (its
  // tool_result cannot revive a call the preserved list kept).
  const survivingByEntryId = new Map(
    [...byEntryId].filter(([entryId]) => !deleted(entryId)),
  );
  return sanitizeForResume(
    expandParallelToolGroups(chain, survivingByEntryId, refOf),
    survivingByEntryId,
  );
}
