/**
 * The session tree's rows, shared by `format tree` and `/tree`: a
 * git-log-style DAG, rows in parent-map order with the active chain in
 * column 0 (see docs/specs/tree-presentation.md). The graph geometry is
 * dag-lines.ts (generic); this file owns the clauctl-specific parts: filters
 * and the visible relation; row glyphs, labels and sizes come from the entry
 * views (src/view/entry-view/entry-view.ts). Lenient like `format messages` —
 * verbatim entries drift with Anthropic CLI versions, so unrecognized shapes
 * render generically rather than rejecting.
 */

import type { UUID } from "node:crypto";
import { messageContent, type SessionEntry } from "../core/session/file.ts";
import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  parseTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../core/tree/nodes.ts";
import { displayUuid } from "../core/uuid.ts";
import {
  abnormalStopReason,
  hasText,
  isPromptEntry,
  toolResultOnly,
} from "../core/session/entry-predicates.ts";
import { hasContentBlock } from "../core/generated/text.ts";
import { entryRow } from "./entry-view/index.ts";
import { renderDagLines, type DagLine, type DagRow } from "./dag-lines.ts";

export const FILTER_MODES = [
  "conversation",
  "no-tools",
  "user-only",
  "all",
  "raw",
] as const;
export type FilterMode = (typeof FILTER_MODES)[number];

/** `treeLines` options: the filter is an arbitrary row predicate (a
 *  FilterMode via `passesFilter`, or anything else — e.g. a search that
 *  keeps the tree structure). */
export interface TreeLineOptions {
  filter: (id: TreeNodeStr, entry: SessionEntry) => boolean;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

/** "conversation" is also the /tree selector's filter: every row it keeps
 *  is a valid pick target (a hidden occurrence's pick resolves through
 *  its nearest visible row). */
export function passesFilter(
  entry: SessionEntry,
  isCurrentLeaf: boolean,
  filter: FilterMode,
): boolean {
  switch (filter) {
    // "raw" shows buildTree's output verbatim (formatSessionSnapshot picks
    // the tree); "all" shows every display-tree occurrence.
    case "raw":
    case "all":
      return true;
    case "user-only":
      return isPromptEntry(entry) || entry.isCompactSummary === true;
    case "no-tools":
      // The current-leaf exemption applies to the assistant suppression
      // only (pictl parity): a tool_result leaf is still hidden.
      if (entry.type === "user" && toolResultOnly(entry)) {
        return false;
      }
      return !(
        entry.type === "assistant" &&
        !isCurrentLeaf &&
        hasContentBlock(messageContent(entry), "tool_use") &&
        !hasText(entry) &&
        abnormalStopReason(entry) === undefined
      );
    case "conversation":
      if (
        entry.subtype === "compact_boundary" ||
        isPromptEntry(entry) ||
        entry.isCompactSummary === true
      ) {
        return true;
      }
      return (
        entry.type === "assistant" &&
        (hasText(entry) ||
          abnormalStopReason(entry) !== undefined ||
          isCurrentLeaf)
      );
  }
}

/** The one rendering shared by `format tree` and `/tree`: the rows of
 *  `parentMap` passing `filter`, in parentMap order, hidden rows' children
 *  re-attached to their nearest visible ancestor; the active chain = the
 *  leaf's row → root over that visible relation, where the leaf's row is
 *  currentLeafId itself when it passes, else its nearest visible ancestor
 *  (null → no chain; also for a currentLeafId unknown to the tree).
 *  Labels: the 8-char uuid prefix (`~`-prefixed on relinked ids) unless
 *  `omitUuids`, then the entry view's summary (`width` bounds it) and, with
 *  `sizes`, its size.
 *  Because a row always follows its parent (throws otherwise — a
 *  buildTree/toDisplayTree invariant), one forward pass resolves every
 *  row's nearest visible ancestor. */
export function treeLines(
  parentMap: ParentMap,
  byUuid: ReadonlyMap<UUID, SessionEntry>,
  currentLeafId: TreeNodeStr | null,
  toolCalls: ReadonlyMap<string, ToolCall>,
  options: TreeLineOptions,
): DagLine[] {
  /** Every id → its nearest visible strict ancestor (null = none). */
  const visibleAncestorOf = new Map<TreeNodeStr, TreeNodeStr | null>();
  const visible = new Set<TreeNodeStr>();
  const rows: DagRow[] = [];
  for (const [id, parent] of parentMap) {
    let visibleAncestor: TreeNodeStr | null = null;
    if (parent !== null) {
      if (!visibleAncestorOf.has(parent)) {
        throw new Error(`treeLines: row ${id} precedes its parent ${parent}`);
      }
      visibleAncestor = visible.has(parent)
        ? parent
        : visibleAncestorOf.get(parent)!;
    }
    visibleAncestorOf.set(id, visibleAncestor);
    const ref = parseTreeNodeRef(id);
    const entry = byUuid.get(ref.uuid)!;
    if (!options.filter(id, entry)) {
      continue;
    }
    visible.add(id);
    const row = entryRow(entry, toolCalls, options.width);
    const summary = row.summary;
    const label = options.omitUuids
      ? summary
      : `${ref.viaBoundary === undefined ? "" : "~"}${displayUuid(ref.uuid)} ${summary}`;
    rows.push({
      id,
      parentId: visibleAncestor,
      glyph: row.glyph,
      label,
      size: options.sizes ? row.size : undefined,
    });
  }
  let leafRow: TreeNodeStr | null = null;
  if (currentLeafId !== null) {
    leafRow = visible.has(currentLeafId)
      ? currentLeafId
      : (visibleAncestorOf.get(currentLeafId) ?? null);
  }
  return renderDagLines(rows, leafRow);
}
