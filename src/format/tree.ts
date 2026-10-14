/**
 * `format tree`: renders a session snapshot as the tree rows
 * (src/view/tree-lines.ts) plus a cursor line.
 */

import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
import { toDisplayTree } from "../core/tree/display-tree.ts";
import { entriesByUuid } from "../core/session/file.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../core/session/track-tool-calls.ts";
import {
  formatTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../core/tree/nodes.ts";
import { dagLineText } from "../view/dag-lines.ts";
import {
  passesFilter,
  treeLines,
  type FilterMode,
} from "../view/tree-lines.ts";
import type { SnapshotDocument } from "./input.ts";

// The `--filter` choices; commands reach view only through format.
export { FILTER_MODES } from "../view/tree-lines.ts";

/** `format tree` / CLI options: the filter is one of the named modes. */
export interface TreeFormatOptions {
  filter: FilterMode;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

/** Whole-input formatter for `format tree`: builds the tree from the
 * snapshot's entries, renders treeLines + the cursor line. `raw` mode
 * renders buildTree's output verbatim; every other mode renders the
 * display tree, with a hidden leaf occurrence mapped to its nearest
 * visible row (the `[cursor: …]` line keeps the true leaf uuid). Relink
 * diagnostics are declared-ignored: interleaving them with the rendered
 * tree would corrupt the output, and invalid relinks still render
 * (un-relinked). */
export function formatSnapshotDocument(
  snapshot: SnapshotDocument,
  options: TreeFormatOptions,
): string {
  const byUuid = entriesByUuid(snapshot.entries);
  const fullTree = buildTree(snapshot.entries, () => {});
  let parentMap: ParentMap;
  let currentLeafId: TreeNodeStr | null;
  if (options.filter === "raw") {
    parentMap = fullTree;
    currentLeafId =
      snapshot.leaf === null ? null : formatTreeNodeRef(snapshot.leaf);
  } else {
    const displayTree = toDisplayTree(
      fullTree,
      toContextTree(fullTree, byUuid),
      byUuid,
    );
    parentMap = displayTree.parentMap;
    const leafNode =
      snapshot.leaf === null
        ? undefined
        : displayTree.nearestVisibleNode(snapshot.leaf);
    currentLeafId = leafNode === undefined ? null : formatTreeNodeRef(leafNode);
  }
  const toolCalls = new Map<string, ToolCall>();
  for (const entry of snapshot.entries) {
    trackToolCalls(entry, toolCalls);
  }
  const lines = treeLines(parentMap, byUuid, currentLeafId, toolCalls, {
    ...options,
    filter: (id, entry) =>
      passesFilter(entry, id === currentLeafId, options.filter),
  }).map((line) => dagLineText(line, options.width));
  lines.push(`[cursor: ${snapshot.leaf?.uuid ?? "null"}]`);
  return `${lines.join("\n")}\n`;
}
