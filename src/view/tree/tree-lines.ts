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
import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  parseTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../../core/tree/nodes.ts";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { displayUuid } from "../../core/uuid.ts";
import {
  type ElementKind,
  type ExpansionLevel,
  NESTED_BLOCK_INDENT,
  renderingLines,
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

/** The row's message at a `textWidth`-wide column: the label (uuid prefix,
 *  then the rendering's header), then the body, whose lines the entry view
 *  already cut unless they are expanded or conversation text; those wrap
 *  at the column. */
function rowMessage(
  label: (header: string) => string,
  shown: ShownEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  style: Style,
  textWidth: number,
): string[] {
  const rendering = entryRendering(shown, toolCalls, levelOf, {
    style,
    maxChars: Math.max(0, textWidth - NESTED_BLOCK_INDENT),
  });
  const body = renderingLines(undefined, rendering.body)
    .flatMap((line) => line.split("\n"))
    .flatMap((line) =>
      textWidth > 0 && line !== "" ? wrapTextWithAnsi(line, textWidth) : [line],
    );
  return [label(rendering.header), ...body];
}

/** The one rendering shared by `format tree` and `/tree`: the rows of
 *  `parentMap` with a shown element (`shownEntry` at `levelOf`), in parentMap
 *  order, hidden rows' children re-attached to their nearest visible
 *  ancestor; the active chain = currentLeafId → root over that visible
 *  relation (currentLeafId always has a row; no chain when it is null or
 *  unknown to the tree).
 *  Labels: the 8-char uuid prefix (`~`-prefixed on relinked ids) unless
 *  `omitUuids`, then the entry rendering's header, its body below; with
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
    const label = (header: string): string =>
      options.omitUuids
        ? header
        : `${ref.viaBoundary === undefined ? "" : "~"}${displayUuid(ref.uuid)} ${header}`;
    rows.push({
      id,
      parentId: visibleAncestor,
      glyph: shown.glyph,
      size: options.sizes ? shown.size : undefined,
      message: (textWidth) =>
        rowMessage(label, shown, toolCalls, levelOf, options.style, textWidth),
    });
  }
  return renderDagLines(
    rows,
    currentLeafId !== null && visible.has(currentLeafId) ? currentLeafId : null,
    options.width,
  );
}
