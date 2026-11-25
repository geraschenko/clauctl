/** A user-turn part as a transcript places it: a command's output is a
 *  result to its command. */

import type { UserTurnPartElement } from "../element/index.ts";
import {
  behindResultGutter,
  RESULT_GUTTER_WIDTH,
  resultGlyph,
} from "../style/index.ts";
import { elementView } from "./element-view.ts";
import type { LinesLevel } from "./expansion-level.ts";
import type { PresentationContext } from "./presentation-context.ts";

/** The part's lines from `elementView.render`, a command's output behind
 *  a grey `⤷` (rendered narrower by the gutter); placement only wraps
 *  the view's lines, so the part renders as every other sink sees it. */
export function placedUserTurnPart(
  element: UserTurnPartElement,
  level: LinesLevel,
  presentationContext: PresentationContext,
): readonly string[] {
  switch (element.part.kind) {
    case "prompt":
    case "slashCommand":
    case "bashInput":
    case "contextTag":
      return elementView.render({ element, level }, presentationContext);
    case "slashCommandOutput":
    case "bashOutput":
      return placedOutput(element, level, presentationContext);
  }
}

/** A command's output behind a grey `⤷`. */
function placedOutput(
  element: UserTurnPartElement,
  level: LinesLevel,
  presentationContext: PresentationContext,
): readonly string[] {
  const lines = elementView.render(
    { element, level },
    {
      ...presentationContext,
      width: presentationContext.width - RESULT_GUTTER_WIDTH,
    },
  );
  const glyph = resultGlyph(presentationContext.style, false);
  switch (level) {
    case "one-line":
      return [`${glyph}${lines[0] ?? ""}`];
    case "collapsed":
    case "expanded":
      return behindResultGutter(lines, glyph);
  }
}
