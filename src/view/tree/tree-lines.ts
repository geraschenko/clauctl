/**
 * The session tree's rows, shared by `format tree` and `/tree`: a
 * git-log-style DAG, rows in parent-map order with the active chain in
 * column 0 (see docs/specs/tree-presentation.md). The graph geometry is
 * dag-lines.ts (generic); this file owns the clauctl-specific parts: which
 * rows show (presentation policy) and the visible relation; row glyphs,
 * sizes and renderings come from the entry rows (src/view/entry-row/),
 * rendered once the graph layout gives each row its text width. Lenient like `format messages` —
 * verbatim entries drift with Anthropic CLI versions, so unrecognized shapes
 * render generically rather than rejecting.
 */

import type { UUID } from "node:crypto";
import { displayUuid, asEntryId, type EntryId } from "../../core/ids.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  entryThinkingSeconds,
  timestampMs,
} from "../../core/session/record-time.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  parseTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../../core/tree/nodes.ts";
import {
  attachedHookOutputLevel,
  type ElementKind,
  type ExpansionLevel,
  showAtLevel,
} from "../element-view/index.ts";
import { type EntryRow, entryRow, entryRowView } from "../entry-row/index.ts";
import type { Style } from "../style/index.ts";
import { renderDagLines, type DagLine, type DagRow } from "./dag-lines.ts";

/** `treeLines` options. `levelOf`: each element kind's level (`format
 *  tree` passes the presentation policy's lookup, `/tree` its lookup
 *  through atMostOneLine). */
export interface TreeLineOptions {
  levelOf: (elementKind: ElementKind) => ExpansionLevel;
  /** The rows' styling; the sink decides whether its lines carry ANSI. */
  style: Style;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

/** The current leaf shows at one-line even when its elements are hidden. */
const LEAF_LEVEL_OF = (): ExpansionLevel => "one-line";

/** The row's message at a `textWidth`-wide column: `labelPrefix` (the
 *  uuid prefix) and the rendering's first line, then its other lines
 *  verbatim; the prefix alone for an empty rendering. The rendering gets
 *  the width the prefix leaves. */
function rowMessage(
  labelPrefix: string,
  row: EntryRow,
  style: Style,
  textWidth: number,
): string[] {
  const [first = "", ...rest] = entryRowView
    .render(row, {
      style,
      width: textWidth - visibleWidth(labelPrefix),
      markdownTheme: undefined,
      hyperlinks: false,
    })
    .elementLines.flat();
  return [`${labelPrefix}${first}`, ...rest];
}

/** The one rendering shared by `format tree` and `/tree`: the rows of
 *  `parentMap` with a shown element (`entryRow` at `levelOf`), in parentMap
 *  order, a call's hook rows at most at its row's level
 *  (attachedHookOutputLevel), hidden rows' children re-attached to their
 *  nearest visible ancestor; the active chain = currentLeafId → root over that visible
 *  relation (currentLeafId always has a row; no chain when it is null or
 *  unknown to the tree).
 *  Labels: the 8-char uuid prefix (`~`-prefixed on relinked ids) unless
 *  `omitUuids`, then the entry rendering's first line, its other lines below; with
 *  `sizes`, the entry's size.
 *  Because a row always follows its parent (throws otherwise — a
 *  buildTree/toDisplayTree invariant), one forward pass resolves every
 *  row's nearest visible ancestor. */
export function treeLines(
  parentMap: ParentMap,
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
  currentLeafId: TreeNodeStr | null,
  toolCalls: ReadonlyMap<string, ToolCall>,
  options: TreeLineOptions,
): DagLine[] {
  /** Every id → its nearest visible strict ancestor (null = none). */
  const visibleAncestorOf = new Map<TreeNodeStr, TreeNodeStr | null>();
  const visible = new Set<TreeNodeStr>();
  /** Every id → the last shown thought block's message id on its parent
   *  chain, through this id (`markContinuedThinking`). */
  const lastThoughtMessageIdThrough = new Map<
    TreeNodeStr,
    string | undefined
  >();
  /** Every shown call row's level (coalesced as one-line, as its row
   *  shows it); a call's row precedes its hook rows. */
  const callLevelByToolUseId = new Map<string, ExpansionLevel>();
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
    const entry = byEntryId.get(ref.entryId)!;
    const thinkingSeconds = entryThinkingSeconds(entry, (uuid) => {
      const parent = byEntryId.get(asEntryId(uuid as UUID));
      return parent === undefined ? undefined : timestampMs(parent.timestamp);
    });
    const callOf = (toolCallId: string): ToolCall | undefined =>
      toolCalls.get(toolCallId);
    const lastThoughtMessageId =
      parent === null ? undefined : lastThoughtMessageIdThrough.get(parent);
    const shownRow = entryRow(
      entry,
      thinkingSeconds,
      callOf,
      options.levelOf,
      lastThoughtMessageId,
    );
    const row =
      (shownRow === undefined
        ? undefined
        : withHookOutputsCapped(
            shownRow,
            callLevelByToolUseId,
            options.levelOf,
          )) ??
      (id === currentLeafId
        ? entryRow(
            entry,
            thinkingSeconds,
            callOf,
            LEAF_LEVEL_OF,
            lastThoughtMessageId,
          )
        : undefined);
    lastThoughtMessageIdThrough.set(
      id,
      row === undefined ? lastThoughtMessageId : row.lastThoughtMessageId,
    );
    if (row === undefined) {
      continue;
    }
    visible.add(id);
    for (const { element, level } of row.shownElements) {
      if (element.kind === "tool") {
        callLevelByToolUseId.set(
          element.toolCallId,
          level === "coalesced" ? "one-line" : level,
        );
      }
    }
    const labelPrefix = options.omitUuids
      ? ""
      : `${ref.viaBoundary === undefined ? "" : "~"}${displayUuid(ref.entryId)} `;
    rows.push({
      id,
      parentId: visibleAncestor,
      glyph: row.glyph,
      size: options.sizes ? row.size : undefined,
      message: (textWidth) =>
        rowMessage(labelPrefix, row, options.style, textWidth),
    });
  }
  return renderDagLines(
    rows,
    currentLeafId !== null && visible.has(currentLeafId) ? currentLeafId : null,
    options.width,
  );
}

/** The row with each hook output of a recorded call row at its
 *  `attachedHookOutputLevel` under that row's level; an output whose call
 *  has no recorded row keeps `elementLevel`'s. Undefined when no element
 *  stays shown. */
function withHookOutputsCapped(
  row: EntryRow,
  callLevelByToolUseId: ReadonlyMap<string, ExpansionLevel>,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): EntryRow | undefined {
  const [first, ...rest] = row.shownElements.flatMap((shownElement) => {
    const { element } = shownElement;
    const callLevel =
      element.kind === "hookOutput" && element.call !== undefined
        ? callLevelByToolUseId.get(element.hookOutput.toolUseId)
        : undefined;
    if (element.kind !== "hookOutput" || callLevel === undefined) {
      return [shownElement];
    }
    const level = attachedHookOutputLevel(
      element.hookOutput,
      callLevel,
      levelOf,
    );
    return level === "hidden" ? [] : [showAtLevel(element, level)];
  });
  return first === undefined
    ? undefined
    : { ...row, shownElements: [first, ...rest] };
}
