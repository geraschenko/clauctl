/**
 * The CLI loader's rules that the tree builders share: the boundary relink
 * (stage 1 of the load pipeline; re-read against 2.1.332,
 * docs/derisk/compact-boundary-injection/FINDINGS.md "The load pipeline":
 * unchanged except a segment-walk fallback for boundaries without
 * preservedMessages and the flag-gated rewind checkpoints, neither
 * modeled, since no writer this module meets produces them) and the entry
 * predicates parallel-tool-group handling is built on. The same FINDINGS
 * section specifies the stages; probe ids in comments (e.g. P10, p14) cite
 * that file.
 * This module owns every relink rule: buildTree, the display transform and
 * the loader reproduction (src/loader-oracle/loaded-context.ts) call in here
 * rather than restating any of them.
 */

import type { UUID } from "node:crypto";
import type { SessionEntry } from "../session/file.ts";
import type { TreeNodeRef, TreeNodeStr } from "./nodes.ts";

/** Sink for corrupt-session-file diagnostics (an invalid relink, a
 *  parentUuid cycle). Required so ignoring them is a visible choice at the
 *  call site — pass `() => {}` to declare it. */
export type OnInvalid = (message: string) => void;

/** A compact_boundary entry's relink instruction, mirroring the jsonl
 *  field names. Validity is a separate question (invalidRelinkReason) —
 *  parsing and validation are distinct in the binary too. */
export interface CompactBoundary {
  uuid: UUID;
  preservedMessages: { anchorUuid: UUID; uuids: UUID[] };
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
    { preservedMessages?: { anchorUuid?: UUID; uuids?: unknown } } | undefined;
  const preserved = metadata?.preservedMessages;
  if (preserved === undefined) {
    return {
      uuid: entry.uuid,
      preservedMessages: { anchorUuid: entry.uuid, uuids: [] },
    };
  }
  if (!Array.isArray(preserved.uuids) || preserved.anchorUuid === undefined) {
    throw new Error(
      `compactBoundaryOf: boundary ${entry.uuid} has malformed preservedMessages`,
    );
  }
  return {
    uuid: entry.uuid,
    preservedMessages: {
      anchorUuid: preserved.anchorUuid,
      uuids: preserved.uuids as UUID[],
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
  const unknownUuid = preserved.uuids.find((uuid) => !precedingUuids.has(uuid));
  if (unknownUuid !== undefined) {
    return `preserved uuid ${unknownUuid} names no earlier entry`;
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
    return { uuid: preserved.uuids.at(-1)!, viaBoundary: boundary!.uuid };
  }
  if (preserved !== undefined && preserved.uuids.includes(rawParent)) {
    return { uuid: rawParent, viaBoundary: boundary!.uuid };
  }
  return { uuid: rawParent };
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
      `parentOfPreserved: boundary ${boundary.uuid} has no preserved uuid at index ${index}`,
    );
  }
  return index === 0
    ? { uuid: preserved.anchorUuid }
    : { uuid: preserved.uuids[index - 1]!, viaBoundary: boundary.uuid };
}

/** The group-collection maps that stage-3 expansion (src/loader-oracle/loaded-context.ts),
 *  set-context and the display tree build from the same code: all assistant entries per API
 *  message.id, and the tool_result user children per call entry. Values are
 *  uuids: byUuid stays the single store of entry payloads, and both
 *  consumers already hold it. First occurrence wins on a duplicated uuid,
 *  matching buildTree; uuid-less entries contribute nothing. */
export interface ToolGroupMaps {
  assistantsByMessageId: Map<string, UUID[]>;
  /** Result entry uuids per CALL ENTRY uuid (each result's parentUuid) —
   *  not per toolu_… tool call id. */
  resultsByCallUuid: Map<UUID, UUID[]>;
}

/** Content blocks of an entry's API message ([] for non-array content). */
interface ContentBlock {
  type?: string;
  /** tool_use block id. */
  id?: string;
  /** tool_result block back-reference to its tool_use block id. */
  tool_use_id?: string;
}
export function contentBlocks(entry: SessionEntry): ContentBlock[] {
  const content = (entry.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? (content as ContentBlock[]) : [];
}

export function apiMessageIdOf(entry: SessionEntry): string | undefined {
  return (entry.message as { id?: string } | undefined)?.id;
}

/** The entry carries a tool_use block — the entry-level "tool call" whose
 *  pairing with its tool_result children preserved-uuids normalization
 *  guards. */
export function isToolCallEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "assistant" &&
    contentBlocks(entry).some((block) => block.type === "tool_use")
  );
}

/** The toolu_… tool_use block ids the entry carries. */
export function toolCallIdsOf(entry: SessionEntry): string[] {
  return contentBlocks(entry)
    .filter((block) => block.type === "tool_use")
    .flatMap((block) => (block.id === undefined ? [] : [block.id]));
}

/** The tool_use block ids the entry's tool_result blocks answer. */
export function toolResultIdsOf(entry: SessionEntry): string[] {
  return contentBlocks(entry)
    .filter((block) => block.type === "tool_result")
    .flatMap((block) =>
      block.tool_use_id === undefined ? [] : [block.tool_use_id],
    );
}

/** The entry carries a tool_result block (a call's user-side child). */
export function isToolResultEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "user" &&
    contentBlocks(entry).some((block) => block.type === "tool_result")
  );
}

/** The entry opens a turn: a user entry that is neither a tool result nor
 *  one the CLI writes inside a turn (a turn companion, a tool's injected
 *  message, a shutdown-stamped row). Stage 4 heals only the calls of a
 *  response no turn opener follows (FINDINGS "The load pipeline", stage 4).
 *  CLI-written continuation nudges also count as inside the turn natively;
 *  they are not modeled, since the CLI writes them only after a response
 *  with no unanswered call. */
export function opensTurn(entry: SessionEntry): boolean {
  return (
    entry.type === "user" &&
    !isToolResultEntry(entry) &&
    entry.turnCompanion !== true &&
    typeof entry.sourceToolUseID !== "string" &&
    entry.interruptedByShutdown !== true
  );
}

/** An entry the CLI writes under a tool call or result without being a
 *  member of the conversation's turn chain: an attachment, a non-boundary
 *  system entry, or a meta user entry (a skill body) — stage 3 recovers
 *  chains of them hanging off a parallel group (see file comment; pinned
 *  by the parallel-group skill-body test in tests/sdk/api-context.test.ts). */
export function isTailEntry(entry: SessionEntry): boolean {
  switch (entry.type) {
    case "attachment":
      return true;
    case "system":
      return entry.subtype !== "compact_boundary";
    case "user":
      return entry.isMeta === true && !isToolResultEntry(entry);
    case undefined:
    default:
      return false;
  }
}

/** Every content block is thinking — the shape stage 4 drops when a whole
 *  API-message group reduces to it (p19; see file comment). */
export function isThinkingOnlyEntry(entry: SessionEntry): boolean {
  const blocks = contentBlocks(entry);
  return (
    blocks.length > 0 &&
    blocks.every(
      (block) =>
        // The API's two thinking block kinds; the SDK's BetaContentBlock
        // union (node_modules/@anthropic-ai/sdk/resources/beta/messages/
        // messages.d.ts) is the reference for possible block types.
        // redacted_thinking is thinking the API returned encrypted;
        // classing it as thinking-kind follows the API's typing — the p19
        // probes exercised only plain thinking.
        block.type === "thinking" || block.type === "redacted_thinking",
    )
  );
}

export function appendToGroup<K>(
  map: Map<K, UUID[]>,
  key: K,
  entryUuid: UUID,
): void {
  const group = map.get(key);
  if (group === undefined) {
    map.set(key, [entryUuid]);
  } else {
    group.push(entryUuid);
  }
}

export function toolGroupMaps(entries: SessionEntry[]): ToolGroupMaps {
  const assistantsByMessageId = new Map<string, UUID[]>();
  const resultsByCallUuid = new Map<UUID, UUID[]>();
  const seenUuids = new Set<UUID>();
  for (const entry of entries) {
    if (entry.uuid === undefined || seenUuids.has(entry.uuid)) {
      continue;
    }
    seenUuids.add(entry.uuid);
    if (entry.type === "assistant") {
      const apiMessageId = apiMessageIdOf(entry);
      if (apiMessageId !== undefined) {
        appendToGroup(assistantsByMessageId, apiMessageId, entry.uuid);
      }
    } else if (entry.parentUuid != null && isToolResultEntry(entry)) {
      appendToGroup(resultsByCallUuid, entry.parentUuid, entry.uuid);
    }
  }
  return { assistantsByMessageId, resultsByCallUuid };
}
