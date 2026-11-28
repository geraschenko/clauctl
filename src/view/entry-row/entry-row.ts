/** A session entry's row: its marks and its shown elements, as a sink
 *  places it before rendering it at the row's width. */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { type EntryElement, entryElements } from "../element/index.ts";
import {
  type ElementKind,
  type ExpansionLevel,
  markContinuedThinkingShown,
  type ShownElement,
  type ShownElementGroup,
  shownElements,
} from "../element-view/index.ts";
import { type EntryMarks, entryMarks } from "./entry-marks.ts";
import { entryPlaceholder } from "./entry-placeholder.ts";

/** What a sink needs to place an entry's row before rendering it at the
 *  row's width: a row shows at least one element. */
export interface EntryRow extends EntryMarks, ShownElementGroup {
  readonly shownElements: readonly [ShownElement, ...ShownElement[]];
}

/** The entry's row: its elements' `shownElements`, after rows whose last
 *  shown thought block is `lastThoughtMessageId`'s; undefined when every
 *  element is hidden (the next row then follows the rows before it). */
export function entryRow(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  lastThoughtMessageId: string | undefined,
): EntryRow | undefined {
  const [first, ...rest] = entryElements(entry, thinkingSeconds, callOf);
  const elements: readonly [EntryElement, ...EntryElement[]] =
    first === undefined ? [entryPlaceholder(entry)] : [first, ...rest];
  const marked = markContinuedThinkingShown(
    shownElements(elements, levelOf),
    lastThoughtMessageId,
  );
  const [firstShown, ...restShown] = marked.shownElements;
  return firstShown === undefined
    ? undefined
    : {
        ...entryMarks(entry, elements),
        shownElements: [firstShown, ...restShown],
        lastThoughtMessageId: marked.lastThoughtMessageId,
      };
}
