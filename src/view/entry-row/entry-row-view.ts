/** An entry row rendered: each shown element through its element view. */

import {
  elementView,
  type LinesRendering,
  placedUserTurnPart,
  type PresentationContext,
} from "../element-view/index.ts";
import type { EntryRow, ShownElement } from "./entry-row.ts";

/** An entry row's elements' renderings, in order. */
export interface EntryRendering {
  readonly elementRenderings: readonly LinesRendering[];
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
    elementRenderings: entryRow.shownElements.map((shownElement) =>
      shownElementRendering(shownElement, presentationContext),
    ),
  }),
};

function shownElementRendering(
  { element, level }: ShownElement,
  presentationContext: PresentationContext,
): LinesRendering {
  const linesLevel = level === "coalesced" ? "one-line" : level;
  const rendering =
    element.kind === "userTurnPart" && linesLevel !== "one-line"
      ? placedUserTurnPart(element.part, linesLevel, presentationContext)
      : elementView.render(element, linesLevel, presentationContext);
  if (rendering.level === "coalesced") {
    // A view renders at the level asked or higher, never coalesced when
    // asked for lines.
    throw new Error(`${element.kind} rendered coalesced at ${linesLevel}`);
  }
  return rendering;
}
