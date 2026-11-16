/** A session entry's row: its marks and its shown elements, as a sink
 *  places it before rendering it at the row's width. */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { entryElements } from "../element/index.ts";
import {
  type ElementKind,
  type ExpansionLevel,
  markContinuedThinkingShown,
  type ShownElement,
  type ShownElementGroup,
  shownElements,
} from "../element-view/index.ts";
import { type EntryMarks, entryMarks } from "./entry-marks.ts";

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
  const elements = entryElements(entry, thinkingSeconds, callOf);
  const marked = markContinuedThinkingShown(
    shownElements(elements, levelOf),
    lastThoughtMessageId,
  );
  const [first, ...rest] = marked.shownElements;
  return first === undefined
    ? undefined
    : {
        ...entryMarks(entry, elements),
        shownElements: [first, ...rest],
        lastThoughtMessageId: marked.lastThoughtMessageId,
      };
}
