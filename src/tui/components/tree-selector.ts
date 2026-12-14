/**
 * The `/tree` picker: the session tree rendered as `clauctl format tree
 * --show conversation` renders it, each row one line (shared treeLines,
 * uuids omitted), with pi-style search and navigation over the row lines. Pick semantics
 * (resolveTreePick) live here too; interactive-mode owns the busy gate and
 * the set-context request.
 */

import type { EntryId } from "../../core/ids.ts";
import {
  Container,
  getKeybindings,
  truncateToWidth,
  type Focusable,
} from "@earendil-works/pi-tui";
import type { ContextTree } from "../../core/tree/context-tree.ts";
import type { DisplayTree } from "../../core/tree/display-tree.ts";
import {
  compactBoundaryOf,
  type CompactBoundary,
} from "../../core/tree/relink.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  formatTreeNodeRef,
  parseTreeNodeRef,
  type ParentMap,
  type TreeNodeRef,
  type TreeNodeStr,
} from "../../core/tree/nodes.ts";
import { dagLineText, type DagLine, treeLines } from "../../view/tree/index.ts";
import {
  type UserTurnPart,
  userContent,
  userText,
  userTurnPartsFromText,
} from "../../view/element/index.ts";
import {
  atMostOneLine,
  CONVERSATION_SOURCE,
  DEFAULT_SOURCE,
  policyLevel,
  type PresentationPolicy,
} from "../../view/presentation-policy/index.ts";
import { userTextKind } from "../../core/session/entry-predicates.ts";
import type { TreeSettings } from "../../core/settings.ts";
import { keyHints } from "../keybindings.ts";
import { theme } from "../theme.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { PLAIN_STYLE } from "../../view/style/index.ts";

const MAX_VISIBLE_LINES = 15;

/** /tree's rows: the conversation preset, each row one line. */
const TREE_PRESENTATION_POLICY: PresentationPolicy = [
  DEFAULT_SOURCE,
  CONVERSATION_SOURCE,
];

/** A pick is always a rewind: `rewindTo` names the occurrence whose
 *  context becomes the session's (null: the empty context); `editorText`
 *  prefills the editor. */
export interface TreePick {
  rewindTo: TreeNodeRef | null;
  editorText?: string;
}

/** The state right after `boundary` took effect — the last row of its
 *  block: up_to (anchor = summary) prefers the last preserved relinked row
 *  over the summary, the other shapes the summary over the last preserved
 *  row; null when neither is a context-tree occurrence (a wipe, or a
 *  rejected relink without a summary). */
function compactionTip(
  contextTree: ContextTree,
  boundary: CompactBoundary,
  summaryEntryId: EntryId | undefined,
): TreeNodeRef | null {
  const lastPreserved = boundary.preservedMessages.uuids.at(-1);
  const preservedTip: TreeNodeRef[] =
    lastPreserved === undefined
      ? []
      : [{ entryId: lastPreserved, viaBoundary: boundary.entryId }];
  const summaryTip: TreeNodeRef[] =
    summaryEntryId === undefined ? [] : [{ entryId: summaryEntryId }];
  const anchorIsSummary =
    boundary.preservedMessages.anchorUuid !== boundary.entryId;
  const candidates = anchorIsSummary
    ? [...preservedTip, ...summaryTip]
    : [...summaryTip, ...preservedTip];
  return (
    candidates.find((tip) =>
      contextTree.parentMap.has(formatTreeNodeRef(tip)),
    ) ?? null
  );
}

/**
 * What a picked row asks for, in context-tree terms.
 *  * Summary or boundary → the compaction stays in effect: its `compactionTip`
 *  * A human prompt (`userTextKind`) → the state just before it, its
 *    context-tree parent (null at a root), with the prompt's text as
 *    editorText so it can be edited and re-sent
 *  * Anything else (assistant, non-human user entry, tool result, system or
 *    attachment entry) → itself, no editorText
 *
 * NOTE: For an "up_to" summary, the summary appears in the assistant's
 * context _before_ the preserved uuids. However, it's presented to the user
 * as appearing _after_ the preserved uuids. So if the user picks the
 * summary, their expectation is that the preserved uuids remain in context.
 */
export function resolveTreePick(
  contextTree: ContextTree,
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
  pick: TreeNodeRef,
): TreePick {
  const pickedEntry = byEntryId.get(pick.entryId);
  if (pickedEntry?.subtype === "compact_boundary") {
    const summary = [...byEntryId.values()].find(
      (entry) =>
        entry.isCompactSummary === true && entry.parentUuid === pick.entryId,
    );
    return {
      rewindTo: compactionTip(
        contextTree,
        compactBoundaryOf(pickedEntry),
        summary?.uuid,
      ),
    };
  }
  const boundary =
    pickedEntry?.isCompactSummary === true && pickedEntry.parentUuid != null
      ? byEntryId.get(pickedEntry.parentUuid)
      : undefined;
  if (boundary?.subtype === "compact_boundary") {
    return {
      rewindTo: compactionTip(
        contextTree,
        compactBoundaryOf(boundary),
        pick.entryId,
      ),
    };
  }
  if (pickedEntry === undefined || userTextKind(pickedEntry) !== "prompt") {
    return { rewindTo: pick };
  }
  const parent = contextTree.parentMap.get(formatTreeNodeRef(pick)) ?? null;
  return {
    rewindTo: parent === null ? null : parseTreeNodeRef(parent),
    // From `userText`, not `userTurnParts`: the editor gets the words
    // alone, without the `[image]` marks the transcript shows.
    editorText: typedTurnText(
      userTurnPartsFromText(userText(userContent(pickedEntry) ?? "")),
    ),
  };
}

/**
 * A prompt as it was typed, to edit and send again. The session file
 * stores a slash command and a `!` shell command as the CLI's tags; what
 * the CLI added around the typed text (command output, context tags) is
 * left out.
 */
function typedTurnText(userTurnParts: readonly UserTurnPart[]): string {
  return userTurnParts
    .flatMap((part): string[] => {
      switch (part.kind) {
        case "prompt":
          return [part.text];
        case "slashCommand":
          return [
            part.args === "" ? part.command : `${part.command} ${part.args}`,
          ];
        case "bashInput":
          return [`!${part.command}`];
        case "slashCommandOutput":
        case "bashOutput":
        case "contextTag":
          return [];
      }
    })
    .join("\n");
}

/** Printable input (no C0/C1 control characters) appends to the search. */
function isPrintable(data: string): boolean {
  return (
    data.length > 0 &&
    ![...data].some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 0x7f || (code >= 0x80 && code <= 0x9f);
    })
  );
}

/** The conversation-filtered tree as `format tree` renders it (uuids
 *  omitted), at the width last asked for: row summaries are width-bounded,
 *  so the lines are recomputed when the width changes and reused while it
 *  holds. */
class TreeLines {
  private readonly parentMap: ParentMap;
  private readonly byEntryId: ReadonlyMap<EntryId, SessionEntry>;
  private readonly currentLeafId: TreeNodeStr | null;
  private readonly toolCalls: ReadonlyMap<string, ToolCall>;
  private readonly treeSettings: TreeSettings;
  private lines: readonly DagLine[] = [];
  private width: number | undefined;

  constructor(
    parentMap: ParentMap,
    byEntryId: ReadonlyMap<EntryId, SessionEntry>,
    currentLeafId: TreeNodeStr | null,
    toolCalls: ReadonlyMap<string, ToolCall>,
    treeSettings: TreeSettings,
  ) {
    this.parentMap = parentMap;
    this.byEntryId = byEntryId;
    this.currentLeafId = currentLeafId;
    this.toolCalls = toolCalls;
    this.treeSettings = treeSettings;
  }

  at(width: number): readonly DagLine[] {
    if (this.width !== width) {
      this.width = width;
      this.lines = treeLines(
        this.parentMap,
        this.byEntryId,
        this.currentLeafId,
        this.toolCalls,
        {
          levelOf: (kind) =>
            atMostOneLine(policyLevel(TREE_PRESENTATION_POLICY, kind)),
          style: PLAIN_STYLE,
          width,
          omitUuids: true,
          sizes: this.treeSettings.showSizes,
        },
      );
    }
    return this.lines;
  }
}

/** The lines a search shows: all of `lines` when `searchQuery` is blank,
 *  else the row lines whose label contains every whitespace-separated token
 *  of it (case-insensitive) — a flat list, connector lines dropped. The
 *  current-leaf exemption is part of treeLines' row visibility only: a search that
 *  doesn't match the leaf hides it (pi parity). */
function filterLines(
  lines: readonly DagLine[],
  searchQuery: string,
): readonly DagLine[] {
  const tokens = searchQuery
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token !== "");
  if (tokens.length === 0) {
    return lines;
  }
  return lines.filter((line) => {
    if (line.kind !== "node") {
      return false;
    }
    const label = line.label.toLowerCase();
    return tokens.every((token) => label.includes(token));
  });
}

export class TreeSelectorComponent extends Container implements Focusable {
  focused = false;

  private readonly treeLines: TreeLines;
  /** Display-tree parent relation (layout ids), for
   *  nearest-visible-ancestor selection recovery when search hides the
   *  selected row. */
  private readonly parentMap: ParentMap;
  private readonly onSelect: (pick: TreeNodeRef) => void;
  private readonly onCancel: () => void;

  private searchQuery = "";
  /** What is shown: the tree, or its search matches (filterLines). */
  private lines: readonly DagLine[] = [];
  /** The inputs `lines` derives from: the shown lines are re-derived when
   *  the width-rendered tree or the query changes, never on navigation. */
  private shownInputs:
    { tree: readonly DagLine[]; searchQuery: string } | undefined;
  /** Index into `lines`; always a node line when any exists. */
  private selectedLine = 0;
  private lastSelectedId: TreeNodeStr | null;
  private warning: string | undefined;

  constructor(
    leaf: TreeNodeRef | null,
    displayTree: DisplayTree,
    byEntryId: ReadonlyMap<EntryId, SessionEntry>,
    toolCalls: ReadonlyMap<string, ToolCall>,
    treeSettings: TreeSettings,
    onSelect: (pick: TreeNodeRef) => void,
    onCancel: () => void,
  ) {
    super();
    // A hidden leaf occurrence's row is its nearest visible row (a rootless
    // hidden chain → no active chain, matching filtered-leaf behavior).
    const leafNode =
      leaf === null ? undefined : displayTree.nearestVisibleNode(leaf);
    const currentLeafId =
      leafNode === undefined ? null : formatTreeNodeRef(leafNode);
    this.parentMap = displayTree.parentMap;
    this.treeLines = new TreeLines(
      displayTree.parentMap,
      byEntryId,
      currentLeafId,
      toolCalls,
      treeSettings,
    );
    this.onSelect = onSelect;
    this.onCancel = onCancel;
    this.lastSelectedId = currentLeafId;
  }

  /** Persistent warning line for contextChanged-while-open. */
  setWarning(text: string): void {
    this.warning = text;
  }

  /** Show `lines`, keeping the selection on the same row where it is still
   *  shown (else its nearest shown ancestor, else the nearest row). */
  private showLines(lines: readonly DagLine[]): void {
    const selected = this.lines[this.selectedLine];
    if (selected?.kind === "node") {
      this.lastSelectedId = selected.rowId;
    }
    this.lines = lines;
    this.selectedLine =
      this.lastSelectedId === null
        ? this.nearestSelectableLine(0, 1)
        : this.nearestVisibleIndex(this.lastSelectedId);
  }

  /** The line of `id` if shown, else its nearest shown ancestor, else a
   *  clamp of the previous selection (snapped to a selectable line). */
  private nearestVisibleIndex(id: TreeNodeStr): number {
    const indexById = new Map<TreeNodeStr, number>();
    for (const [index, line] of this.lines.entries()) {
      if (line.kind === "node") {
        indexById.set(line.rowId, index);
      }
    }
    let currentId: TreeNodeStr | null = id;
    while (currentId !== null) {
      const index = indexById.get(currentId);
      if (index !== undefined) {
        return index;
      }
      currentId = this.parentMap.get(currentId) ?? null;
    }
    return this.nearestSelectableLine(this.selectedLine, -1);
  }

  /** The nearest node line at or beyond `from` (clamped into
   *  range) in `direction` (+1/-1), falling back to the other direction;
   *  the clamped `from` when there is none at all. */
  private nearestSelectableLine(from: number, direction: 1 | -1): number {
    const start = Math.max(0, Math.min(from, this.lines.length - 1));
    for (const step of [direction, -direction]) {
      for (
        let index = start;
        index >= 0 && index < this.lines.length;
        index += step
      ) {
        if (this.lines[index]!.kind === "node") {
          return index;
        }
      }
    }
    return start;
  }

  private lineText(line: DagLine, width: number): string {
    if (line.kind !== "node") {
      return dagLineText(line, width);
    }
    // Search view: a flat list of node lines without their graph.
    const shown =
      this.searchQuery === ""
        ? line
        : { ...line, graphBeforeGlyph: "", graphAfterGlyph: "" };
    const isRelinked = line.rowId.includes("@");
    return dagLineText(
      shown,
      width,
      isRelinked ? (glyph) => theme.fg("dim", glyph) : undefined,
    );
  }

  override render(width: number): string[] {
    const tree = this.treeLines.at(width);
    if (
      this.shownInputs?.tree !== tree ||
      this.shownInputs.searchQuery !== this.searchQuery
    ) {
      this.shownInputs = { tree, searchQuery: this.searchQuery };
      this.showLines(filterLines(tree, this.searchQuery));
    }
    const lines: string[] = [];
    const hint = keyHints(getKeybindings(), [
      ["tui.select.confirm", "to rewind"],
      ["tui.select.cancel", "to cancel"],
    ]).join(", ");
    lines.push(
      truncateToWidth(
        theme.fg(
          "accent",
          hint === "" ? "pick a tree entry" : `pick a tree entry (${hint})`,
        ),
        width,
        "…",
      ),
    );
    if (this.lines.length === 0) {
      lines.push(theme.fg("dim", "(no matching entries)"));
    } else {
      const start = Math.max(
        0,
        Math.min(
          this.selectedLine - Math.floor(MAX_VISIBLE_LINES / 2),
          this.lines.length - MAX_VISIBLE_LINES,
        ),
      );
      const end = Math.min(start + MAX_VISIBLE_LINES, this.lines.length);
      for (let index = start; index < end; index += 1) {
        const line = this.lineText(this.lines[index]!, width);
        lines.push(index === this.selectedLine ? theme.inverse(line) : line);
      }
    }
    if (this.searchQuery !== "") {
      lines.push(
        truncateToWidth(
          theme.fg("dim", `search: ${this.searchQuery}`),
          width,
          "…",
        ),
      );
    }
    if (this.warning !== undefined) {
      lines.push(
        truncateToWidth(theme.fg("warning", this.warning), width, "…"),
      );
    }
    return lines;
  }

  handleInput(data: string): void {
    // Every chord resolves through the global registry; printable input is
    // search text.
    const keybindings = getKeybindings();
    if (keybindings.matches(data, "tui.select.up")) {
      this.selectedLine = this.nearestSelectableLine(this.selectedLine - 1, -1);
    } else if (keybindings.matches(data, "tui.select.down")) {
      this.selectedLine = this.nearestSelectableLine(this.selectedLine + 1, 1);
    } else if (keybindings.matches(data, "tui.select.pageUp")) {
      this.selectedLine = this.nearestSelectableLine(
        this.selectedLine - MAX_VISIBLE_LINES,
        -1,
      );
    } else if (keybindings.matches(data, "tui.select.pageDown")) {
      this.selectedLine = this.nearestSelectableLine(
        this.selectedLine + MAX_VISIBLE_LINES,
        1,
      );
    } else if (keybindings.matches(data, "tui.select.confirm")) {
      const selectedDagLine = this.lines[this.selectedLine];
      if (selectedDagLine?.kind === "node") {
        // Row ids ARE formatTreeNodeRef output, so the pick recovers the
        // occurrence directly — no parallel bookkeeping.
        this.onSelect(parseTreeNodeRef(selectedDagLine.rowId));
      }
    } else if (keybindings.matches(data, "tui.select.cancel")) {
      if (this.searchQuery !== "") {
        this.searchQuery = "";
      } else {
        this.onCancel();
      }
    } else if (keybindings.matches(data, "tui.editor.deleteCharBackward")) {
      this.searchQuery = this.searchQuery.slice(0, -1);
    } else if (isPrintable(data)) {
      this.searchQuery += data;
    }
  }
}
