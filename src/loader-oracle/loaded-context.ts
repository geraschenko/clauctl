/**
 * A faithful reproduction of the CLI's session loader: what the next
 * appended message sees after a resume. It is the oracle that verifies the
 * context tree (context-check.ts, scripts/check-context-at.ts) and is
 * never used for product decisions. It mirrors the binary, whole-file maps
 * and all, rather than being designed for incremental use. Stages: 1
 * boundary relink + cut, 2 root-to-leaf walk, 3 parallel-tool-group
 * expansion, 4 resume sanitization. Stage 5, wire normalization, happens
 * per request inside the CLI and is out of scope. Ported from the
 * decompiled 2.1.258 binary and re-read against 2.1.332
 * (docs/derisk/compact-boundary-injection/FINDINGS.md, "The load
 * pipeline"): stages 1–2 unchanged except a segment-walk fallback for
 * boundaries without preservedMessages and the flag-gated rewind
 * checkpoints, neither modeled (no writer this module meets produces
 * them); stage 3 ported from 2.1.280 (file-index splice and recovered
 * tails; README-20260922.md); stage 4's heal scope read from the 2.1.332
 * binary (p20-kill0, p20-kill1, p20-kill1-later,
 * p20-kill1-trailing-system). Wire behavior is
 * pinned by the probe suite (run-suite.mjs + check-reports.mjs) and
 * tests/sdk/api-context.test.ts. "The load pipeline" section of
 * docs/derisk/compact-boundary-injection/FINDINGS.md specifies the stages;
 * probe ids in comments (e.g. P10, p14) cite the same file. The stage-1
 * relink rules live in core/tree/loader.ts, shared with the tree builders.
 */

import type { UUID } from "node:crypto";
import type { SessionEntry } from "../core/session/file.ts";
import {
  apiMessageIdOf,
  appendToGroup,
  compactBoundaryOf,
  contentBlocks,
  effectiveParent,
  invalidRelinkReason,
  isTailEntry,
  isThinkingOnlyEntry,
  isToolCallEntry,
  isToolResultEntry,
  opensTurn,
  parentOfPreserved,
  toolCallIdsOf,
  toolGroupMaps,
  toolResultIdsOf,
  type OnInvalid,
} from "../core/tree/loader.ts";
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
  start: UUID,
  groupRow: SessionEntry,
  childrenOf: ReadonlyMap<UUID, UUID[]>,
  byUuid: ReadonlyMap<UUID, SessionEntry>,
  loaded: ReadonlySet<UUID>,
): UUID[] {
  const chainUuids: UUID[] = [];
  for (let current: UUID | undefined = start; current !== undefined;) {
    const entry = byUuid.get(current)!;
    if (
      loaded.has(current) ||
      entry.isSidechain !== groupRow.isSidechain ||
      !isTailEntry(entry)
    ) {
      return [];
    }
    chainUuids.push(current);
    const unloadedChildren: UUID[] = (childrenOf.get(current) ?? []).filter(
      (child) => !loaded.has(child),
    );
    if (unloadedChildren.length > 1) {
      return [];
    }
    current = unloadedChildren[0];
  }
  return chainUuids;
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
 *  cut off is relinked). byUuid, in file order, is both the entry-payload store and the recovery
 *  universe — pass only entries that survived the relink + cut: an excluded
 *  pre-boundary sibling must NOT be recovered (p20-part1; see file
 *  comment). Precondition: chain is a root-first path, so its refs are
 *  unique. */
function expandParallelToolGroups(
  chain: TreeNodeRef[],
  byUuid: Map<UUID, SessionEntry>,
  refOf: (uuid: UUID) => TreeNodeRef,
): TreeNodeRef[] {
  const { assistantsByMessageId, resultsByCallUuid } = toolGroupMaps([
    ...byUuid.values(),
  ]);
  const fileIndexOf = new Map<UUID, number>();
  const childrenOf = new Map<UUID, UUID[]>();
  for (const [entryUuid, entry] of byUuid) {
    fileIndexOf.set(entryUuid, fileIndexOf.size);
    if (entry.parentUuid != null) {
      appendToGroup(childrenOf, entry.parentUuid, entryUuid);
    }
  }
  const byFileIndex = (a: UUID, b: UUID): number =>
    (fileIndexOf.get(a) ?? Number.MAX_SAFE_INTEGER) -
    (fileIndexOf.get(b) ?? Number.MAX_SAFE_INTEGER);
  const chainIndexOf = new Map(chain.map((ref, index) => [ref.uuid, index]));
  const loaded = new Set(chainIndexOf.keys());
  const seenGroups = new Set<string>();
  const splices: { start: number; end: number; recovered: UUID[] }[] = [];
  for (const [index, ref] of chain.entries()) {
    const entry = byUuid.get(ref.uuid);
    const apiMessageId =
      entry?.type === "assistant" ? apiMessageIdOf(entry) : undefined;
    if (apiMessageId === undefined || seenGroups.has(apiMessageId)) {
      continue;
    }
    seenGroups.add(apiMessageId);
    const members = assistantsByMessageId.get(apiMessageId) ?? [ref.uuid];
    const groupRows = [
      ...members,
      ...members.flatMap((member) => resultsByCallUuid.get(member) ?? []),
    ];
    const recovered = groupRows.filter((row) => !loaded.has(row));
    for (const row of recovered) {
      loaded.add(row);
    }
    if (members.some((member) => isToolCallEntry(byUuid.get(member)!))) {
      for (const row of groupRows) {
        for (const child of childrenOf.get(row) ?? []) {
          for (const tail of tailChainFrom(
            child,
            byUuid.get(row)!,
            childrenOf,
            byUuid,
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
      continuesGroupSpan(byUuid.get(chain[end]!.uuid)!, apiMessageId)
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
        byFileIndex(recovered[next]!, ref.uuid) < 0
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
  byUuid: Map<UUID, SessionEntry>,
): TreeNodeRef[] {
  const groupOf = (entry: SessionEntry, entryUuid: UUID): string =>
    apiMessageIdOf(entry) ?? entryUuid;
  const resolvedCallIds = new Set<string>();
  /** The last API response's group while no turn opener follows it. */
  let healedGroup: string | undefined;
  for (const ref of chain) {
    const entry = byUuid.get(ref.uuid);
    if (entry === undefined) {
      continue;
    }
    if (entry.type === "assistant") {
      healedGroup = groupOf(entry, ref.uuid);
    } else if (opensTurn(entry)) {
      healedGroup = undefined;
    }
    for (const callId of toolResultIdsOf(entry)) {
      resolvedCallIds.add(callId);
    }
  }
  const isDeadCall = (entry: SessionEntry, entryUuid: UUID): boolean => {
    if (entry.type !== "assistant") {
      return false;
    }
    const blocks = contentBlocks(entry);
    return (
      blocks.length > 0 &&
      blocks.every((block) => block.type === "tool_use") &&
      !toolCallIdsOf(entry).some((callId) => resolvedCallIds.has(callId)) &&
      groupOf(entry, entryUuid) !== healedGroup
    );
  };
  /** Remaining assistant members per API message id (id-less assistants
   *  are their own singleton group), collected while filtering. */
  const groupMembers = new Map<string, UUID[]>();
  const afterCallDrop: TreeNodeRef[] = [];
  for (const ref of chain) {
    const entry = byUuid.get(ref.uuid);
    if (entry !== undefined && isDeadCall(entry, ref.uuid)) {
      continue;
    }
    if (entry?.type === "assistant") {
      appendToGroup(groupMembers, groupOf(entry, ref.uuid), ref.uuid);
    }
    afterCallDrop.push(ref);
  }
  const dropped = new Set<UUID>();
  for (const members of groupMembers.values()) {
    if (members.every((member) => isThinkingOnlyEntry(byUuid.get(member)!))) {
      for (const member of members) {
        dropped.add(member);
      }
    }
  }
  return afterCallDrop.filter((ref) => !dropped.has(ref.uuid));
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
  const byUuid = new Map<UUID, SessionEntry>();
  const firstIndexOf = new Map<UUID, number>();
  const lastIndexOf = new Map<UUID, number>();
  for (const [index, entry] of entries.entries()) {
    if (entry.uuid !== undefined) {
      byUuid.set(entry.uuid, entry);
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
        `boundary ${boundary.uuid} has a raw parentUuid — unexpected producer behavior; the loaded context may be wrong`,
      );
    }
    const invalidReason = invalidRelinkReason(
      {
        has: (uuid) => (firstIndexOf.get(uuid as UUID) ?? Infinity) < cutIndex,
      },
      boundary,
    );
    if (invalidReason !== undefined) {
      // Deliberate divergence (see Edge cases in docs/specs/session-tree.md):
      // the binary aborts the whole transform and loads raw parents,
      // resurrecting pre-boundary context; we treat the boundary as a full
      // wipe instead — the safe direction for a corrupt file.
      onInvalid(
        `boundary ${boundary.uuid}: invalid preservedMessages (${invalidReason}) — treating the boundary as a full context wipe`,
      );
      boundary = {
        uuid: boundary.uuid,
        preservedMessages: { anchorUuid: boundary.uuid, uuids: [] },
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
        ? { uuid: preservedUuids.at(-1)!, viaBoundary: boundary.uuid }
        : { uuid: boundary.preservedMessages.anchorUuid };

  /** Cut away by the boundary: last occurrence before it and not preserved. */
  const deleted = (uuid: UUID): boolean => {
    const lastIndex = lastIndexOf.get(uuid);
    return (
      lastIndex !== undefined &&
      lastIndex < cutIndex &&
      !preservedIndex.has(uuid)
    );
  };

  /** A ref's loaded occurrence: relinked when its uuid is preserved. */
  const refOf = (uuid: UUID): TreeNodeRef =>
    preservedIndex.has(uuid) ? { uuid, viaBoundary: boundary!.uuid } : { uuid };

  /** The transformed relation (ref.uuid must exist in byUuid). Boundaries
   *  end chains: their logical anchoring is tree-domain placement, not a
   *  loaded edge. */
  const parentOf = (ref: TreeNodeRef): TreeNodeRef | undefined => {
    const entry = byUuid.get(ref.uuid)!;
    if (entry.subtype === "compact_boundary") {
      return undefined;
    }
    const index = preservedIndex.get(ref.uuid);
    if (index !== undefined) {
      return parentOfPreserved(boundary!, index);
    }
    const parent = effectiveParent(boundary, entry);
    if (
      parent !== undefined &&
      deleted(parent.uuid) &&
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
  let walked = new Set<UUID>();
  let appending = false;
  let redirected = false;
  const lastSurviving = entries.findLast(
    (entry) => entry.uuid !== undefined && !deleted(entry.uuid),
  )?.uuid;
  let current = lastSurviving === undefined ? undefined : refOf(lastSurviving);
  while (current !== undefined) {
    if (walked.has(current.uuid)) {
      onInvalid(
        `loadedContext walk revisited ${current.uuid} — parent cycle in the session file; stopping`,
      );
      break;
    }
    walked.add(current.uuid);
    const entry = byUuid.get(current.uuid);
    if (entry === undefined || deleted(current.uuid)) {
      // Known divergence from the 2.1.258 binary (corrupted files only):
      // its resume chain builder repairs a parent pointer that names no
      // file entry by splicing to the nearest earlier entry within 5s with
      // matching isSidechain (telemetry tengu_chain_timestamp_fallback).
      // We end the walk instead. No known producer writes dangling
      // parents, so this only differs on corrupt or hand-edited files.
      break;
    }
    if (
      !appending &&
      !redirected &&
      (entry.subtype === "compact_boundary" ||
        current.uuid === boundary?.preservedMessages.anchorUuid)
    ) {
      if (preservedUuids.length === 0) {
        break; // a wipe: nothing survives the boundary
      }
      redirected = true;
      current = preservedTail;
      walked = new Set();
      continue;
    }
    if (entry.subtype === "compact_boundary") {
      break;
    }
    if (entry.type === "user" || entry.type === "assistant") {
      appending = true;
    }
    if (appending) {
      chain.push(current);
    }
    current = parentOf(current);
  }
  chain.reverse();
  // Stages 3 + 4 over the entries that survived the cut: an entry a
  // boundary cut away must be neither recovered nor consulted (its
  // tool_result cannot revive a call the preserved list kept).
  const survivingByUuid = new Map(
    [...byUuid].filter(([entryUuid]) => !deleted(entryUuid)),
  );
  return sanitizeForResume(
    expandParallelToolGroups(chain, survivingByUuid, refOf),
    survivingByUuid,
  );
}
