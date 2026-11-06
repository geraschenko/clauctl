/**
 * Entry views: a session entry's tree row — a glyph (glyphs.ts vocabulary),
 * an approximate size in model-visible chars, and a rendering of its shown
 * elements composed from their element views — for `format tree`, `/tree`
 * and `format entries` (docs/specs/entry-views.md). One file per
 * EntryContent kind; entryViewFor dispatches.
 */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ElementKind,
  ExpansionLevel,
  PresentationContext,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";

/** An entry's shown elements' lines in order; its elements render each
 *  at its own level, so the rendering has none. */
export interface EntryRendering {
  readonly lines: readonly string[];
}

export interface EntryView<C extends EntryContent> {
  /** Reads content for the variants: failed result, thinking-only
   *  assistant, attachment rendered to nothing. */
  glyph(content: C): string;
  /** Model-visible chars; reads the raw entry where content loses detail
   *  (non-text tool-result parts). */
  size(entry: SessionEntry, content: C): number;
  /** `content` with only its shown elements (levelOf not hidden);
   *  undefined when none shows and nothing else (an abnormal stop) shows
   *  the entry. An absorbed element takes its absorber's kind: a result or
   *  hook context its call's `tool:<Name>`. An entry without elements
   *  counts as one element of its default kind. */
  shown(
    content: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ): C | undefined;
  /** `shown`'s elements' lines at their levels (elementsLines), each
   *  view's at the context's width. Reads the raw entry for its cwd (tool
   *  calls abbreviate paths). */
  render(
    entry: SessionEntry,
    shown: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
    presentationContext: PresentationContext,
  ): EntryRendering;
}
