/**
 * Direct render of a session file: the attach TUI's replay pipeline
 * (readSessionEntries → buildTree + toDisplayTree → nearestVisibleNode →
 * pathToLeaf, cf. tui/interactive-mode/interactive-mode.ts replay) fed through the exact
 * Transcript the attach TUI uses, without tmux or a live agent.
 * The leaf is the context tree's, matching what get-entries reports for a
 * freshly started daemon. Output is the
 * transcript container only — no footer, editor, status or pending area.
 */

import { DEFAULT_POLICY } from "../../src/view/presentation-policy/index.ts";
import { Container } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { buildTree } from "../../src/core/tree/build-tree.ts";
import { toContextTree } from "../../src/core/tree/context-tree.ts";
import { toDisplayTree } from "../../src/core/tree/display-tree.ts";
import { pathToLeaf } from "../../src/core/tree/nodes.ts";
import {
  entriesById,
  readSessionEntries,
} from "../../src/core/session/file.ts";
import { Transcript } from "../../src/tui/transcript/index.ts";

export function renderSessionFile(
  sessionFilePath: string,
  width: number,
): readonly string[] {
  initTheme("dark");
  const entries = readSessionEntries(sessionFilePath);
  const onInvalid = (message: string): void => {
    console.error(`warning: ${sessionFilePath}: ${message}`);
  };
  const byEntryId = entriesById(entries);
  const fullTree = buildTree(entries, onInvalid);
  const contextTree = toContextTree(fullTree, byEntryId);
  const displayTree = toDisplayTree(fullTree, contextTree, byEntryId);
  const leaf = contextTree.leaf;
  const leafNode =
    leaf === null ? null : (displayTree.nearestVisibleNode(leaf) ?? null);
  const container = new Container();
  const renderer = new Transcript(container, DEFAULT_POLICY);
  renderer.batch(() => {
    for (const ref of pathToLeaf(displayTree.parentMap, byEntryId, leafNode)) {
      renderer.appendResolvedEntry(byEntryId.get(ref.entryId)!);
    }
  });
  return container.render(width);
}
