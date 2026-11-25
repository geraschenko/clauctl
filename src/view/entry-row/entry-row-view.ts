/** An entry row rendered: each shown element through its element view. */

import {
  elementView,
  placedUserTurnPart,
  type PresentationContext,
  type LinesShownElement,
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
  shownElement: ShownElement,
  presentationContext: PresentationContext,
): readonly string[] {
  const linesShownElement = linesShownElementOf(shownElement);
  const { element, level } = linesShownElement;
  return element.kind === "userTurnPart" && level !== "one-line"
    ? placedUserTurnPart(element, level, presentationContext)
    : elementView.render(linesShownElement, presentationContext);
}

/** The shown element at one-line when coalesced. A coalesced tool shows
 *  no hook outputs: a shown one raises its tool to collapsed. */
function linesShownElementOf(shownElement: ShownElement): LinesShownElement {
  if (shownElement.level !== "coalesced") {
    return shownElement;
  }
  const { element } = shownElement;
  return element.kind === "tool"
    ? { element, level: "one-line", hookOutputs: [] }
    : { element, level: "one-line" };
}
