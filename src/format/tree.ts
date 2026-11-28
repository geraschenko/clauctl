/**
 * `format tree`: renders a session snapshot as the tree rows
 * (src/view/tree/tree-lines.ts) plus a cursor line.
 */

import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
import { toDisplayTree } from "../core/tree/display-tree.ts";
import { entriesById } from "../core/session/file.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../core/session/track-tool-calls.ts";
import {
  formatTreeNodeRef,
  type ParentMap,
  type TreeNodeStr,
} from "../core/tree/nodes.ts";
import { dagLineText, treeLines } from "../view/tree/index.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";
import {
  policyLevel,
  type PresentationPolicy,
} from "../view/presentation-policy/index.ts";
import type { SnapshotDocument } from "./input.ts";

/** `format tree` / CLI options. `fullTree`: buildTree's output verbatim
 *  instead of the display tree. */
export interface TreeFormatOptions {
  presentationPolicy: PresentationPolicy;
  fullTree: boolean;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

/** Whole-input formatter for `format tree`: builds the tree from the
 * snapshot's entries, renders treeLines + the cursor line. The display
 * tree (unless `fullTree`) has a hidden leaf occurrence mapped to its nearest
 * visible row (the `[cursor: …]` line keeps the true leaf uuid). Relink
 * diagnostics are declared-ignored: interleaving them with the rendered
 * tree would corrupt the output, and invalid relinks still render
 * (un-relinked). */
export function formatSnapshotDocument(
  snapshot: SnapshotDocument,
  options: TreeFormatOptions,
): string {
  const byEntryId = entriesById(snapshot.entries);
  const fullTree = buildTree(snapshot.entries, () => {});
  let parentMap: ParentMap;
  let currentLeafId: TreeNodeStr | null;
  if (options.fullTree) {
    parentMap = fullTree;
    currentLeafId =
      snapshot.leaf === null ? null : formatTreeNodeRef(snapshot.leaf);
  } else {
    const displayTree = toDisplayTree(
      fullTree,
      toContextTree(fullTree, byEntryId),
      byEntryId,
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
  const lines = treeLines(parentMap, byEntryId, currentLeafId, toolCalls, {
    levelOf: (kind) => policyLevel(options.presentationPolicy, kind),
    style: PLAIN_STYLE,
    width: options.width,
    omitUuids: options.omitUuids,
    sizes: options.sizes,
  }).map((line) => dagLineText(line, options.width));
  lines.push(`[cursor: ${snapshot.leaf?.entryId ?? "null"}]`);
  return `${lines.join("\n")}\n`;
}
