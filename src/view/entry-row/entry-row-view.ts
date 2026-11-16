/** An entry row rendered: each shown element through its element view. */

import {
  elementView,
  placedUserTurnPart,
  type PresentationContext,
  type ShownElement,
} from "../element-view/index.ts";
import type { EntryRow } from "./entry-row.ts";

/** An entry row's elements' lines, in order. */
export interface EntryRendering {
  readonly elementLines: readonly (readonly string[])[];
}

export interface EntryRowView {
  /** Each element at its level, coalesced as one-line (a row has no run
   *  to merge into); a user-turn part above one-line placed
   *  (placedUserTurnPart). */
  render(
    entryRow: EntryRow,
    presentationContext: PresentationContext,
  ): EntryRendering;
}

export const entryRowView: EntryRowView = {
  render: (entryRow, presentationContext) => ({
    elementLines: entryRow.shownElements.map((shownElement) =>
      shownElementLines(shownElement, presentationContext),
    ),
  }),
};

/** A row has no run to merge into, so a coalesced element shows
 *  one-line; command output sits behind its `⤷` above one-line. */
function shownElementLines(
  { element, level }: ShownElement,
  presentationContext: PresentationContext,
): readonly string[] {
  const linesLevel = level === "coalesced" ? "one-line" : level;
  return element.kind === "userTurnPart" && linesLevel !== "one-line"
    ? placedUserTurnPart(element, linesLevel, presentationContext)
    : elementView.render(element, linesLevel, presentationContext);
}
