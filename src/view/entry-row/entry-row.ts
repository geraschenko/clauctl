/** A session entry's row: its marks and its shown elements, as a sink
 *  places it before rendering it at the row's width. */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { type Element, entryElements } from "../element/index.ts";
import {
  type ElementKind,
  elementLevel,
  type ExpansionLevel,
  type ShownLevel,
} from "../element-view/index.ts";
import { type EntryMarks, entryMarks } from "./entry-marks.ts";

/** An element at the level it shows at. */
export interface ShownElement {
  readonly element: Element;
  readonly level: ShownLevel;
}

/** What a sink needs to place an entry's row before rendering it at the
 *  row's width. */
export interface EntryRow extends EntryMarks {
  readonly shownElements: readonly [ShownElement, ...ShownElement[]];
}

/** The entry's row: its elements at `elementLevel`, hidden ones dropped;
 *  undefined when every element is hidden. */
export function entryRow(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): EntryRow | undefined {
  const elements = entryElements(entry, thinkingSeconds, callOf);
  const [first, ...rest] = elements.flatMap((element): ShownElement[] => {
    const level = elementLevel(element, levelOf);
    return level === "hidden" ? [] : [{ element, level }];
  });
  return first === undefined
    ? undefined
    : { ...entryMarks(entry, elements), shownElements: [first, ...rest] };
}
