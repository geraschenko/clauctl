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
  ViewBlock,
  PresentationContext,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";

/** An entry's shown elements as a tree row and its body; its elements
 *  render each at its own level, so the rendering has none. */
export interface EntryRendering {
  readonly header: string;
  readonly body: readonly ViewBlock[];
  readonly nextLevelShowsMore: boolean;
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
  /** `shown`'s elements at their levels: the header joins their one-line
   *  headers; the body holds their blocks (elementsBody). Body lines are cut
   *  to `maxChars` except expanded and conversation lines; the header is
   *  cut too, and a sink that prefixes it (uuid, size column) cuts it
   *  again. Reads the raw entry for its
   *  cwd (tool headers abbreviate paths). */
  render(
    entry: SessionEntry,
    shown: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
    presentationContext: PresentationContext,
  ): EntryRendering;
}
