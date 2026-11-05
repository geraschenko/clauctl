/** A session entry through its entry view, as the tree sinks use it:
 *  placed by `shownEntry`, then rendered at its row's width. */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ElementKind,
  ExpansionLevel,
  PresentationContext,
} from "../element-view/index.ts";
import { entryContent, type EntryContent } from "../element/index.ts";
import { entryViewFor } from "./entry-view-for.ts";
import type { EntryRendering } from "./entry-view.ts";

/** An entry with at least one shown element (`shownEntry`): what a tree
 *  needs to place its row before rendering it at the row's width. */
export interface ShownEntry {
  readonly entry: SessionEntry;
  /** Describes the whole entry, hidden elements included. */
  readonly glyph: string;
  readonly size: number;
  /** The entry's content restricted to its shown elements. */
  readonly shown: EntryContent;
}

/** The entry with only its shown elements (`entryContent`, then
 *  `levelOf`); undefined when every element is hidden and no abnormal stop
 *  shows the entry. */
export function shownEntry(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownEntry | undefined {
  const content = entryContent(entry);
  const view = entryViewFor(content);
  const shown = view.shown(content, toolCalls, levelOf);
  return shown === undefined
    ? undefined
    : {
        entry,
        glyph: view.glyph(content),
        size: view.size(entry, content),
        shown,
      };
}

/** The shown elements at their levels, at a text column `maxChars` wide
 *  (EntryView.render). */
export function entryRendering(
  { entry, shown }: ShownEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  presentationContext: PresentationContext,
): EntryRendering {
  return entryViewFor(shown).render(
    entry,
    shown,
    toolCalls,
    levelOf,
    presentationContext,
  );
}
