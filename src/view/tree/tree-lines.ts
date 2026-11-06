/**
 * The session tree's rows, shared by `format tree` and `/tree`: a
 * git-log-style DAG, rows in parent-map order with the active chain in
 * column 0 (see docs/specs/tree-presentation.md). The graph geometry is
 * dag-lines.ts (generic); this file owns the clauctl-specific parts: which
 * rows show (presentation policy) and the visible relation; row glyphs,
 * renderings and sizes come from the entry views
 * (src/view/entry-view/), rendered once the graph layout
 * gives each row its text width. Lenient like `format messages` —
 * verbatim entries drift with Anthropic CLI versions, so unrecognized shapes
 * render generically rather than rejecting.
 */

import type { UUID } from "node:crypto";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  parseTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../../core/tree/nodes.ts";
import { displayUuid } from "../../core/uuid.ts";
import {
  type ElementKind,
  type ExpansionLevel,
} from "../element-view/index.ts";
import {
  entryRendering,
  shownEntry,
  type ShownEntry,
} from "../entry-view/index.ts";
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
 *  verbatim; `(no content)` for an empty rendering. The rendering gets the
 *  width the prefix leaves. */
function rowMessage(
  labelPrefix: string,
  shown: ShownEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  style: Style,
  textWidth: number,
): string[] {
  const [first = "(no content)", ...rest] = entryRendering(
    shown,
    toolCalls,
    levelOf,
    {
      style,
      width: textWidth - visibleWidth(labelPrefix),
      markdownTheme: undefined,
      hyperlinks: false,
    },
  ).lines;
  return [`${labelPrefix}${first}`, ...rest];
}

/** The one rendering shared by `format tree` and `/tree`: the rows of
 *  `parentMap` with a shown element (`shownEntry` at `levelOf`), in parentMap
 *  order, hidden rows' children re-attached to their nearest visible
 *  ancestor; the active chain = currentLeafId → root over that visible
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
    const policyShown = shownEntry(entry, toolCalls, options.levelOf);
    const levelOf =
      policyShown === undefined && id === currentLeafId
        ? LEAF_LEVEL_OF
        : options.levelOf;
    const shown =
      policyShown ??
      (levelOf === LEAF_LEVEL_OF
        ? shownEntry(entry, toolCalls, levelOf)
        : undefined);
    if (shown === undefined) {
      continue;
    }
    visible.add(id);
    const labelPrefix = options.omitUuids
      ? ""
      : `${ref.viaBoundary === undefined ? "" : "~"}${displayUuid(ref.uuid)} `;
    rows.push({
      id,
      parentId: visibleAncestor,
      glyph: shown.glyph,
      size: options.sizes ? shown.size : undefined,
      message: (textWidth) =>
        rowMessage(
          labelPrefix,
          shown,
          toolCalls,
          levelOf,
          options.style,
          textWidth,
        ),
    });
  }
  return renderDagLines(
    rows,
    currentLeafId !== null && visible.has(currentLeafId) ? currentLeafId : null,
    options.width,
  );
}
