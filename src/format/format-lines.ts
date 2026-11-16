import type { Element } from "../view/element/index.ts";
import {
  elementView,
  type LinesLevel,
  placedUserTurnPart,
  type PresentationContext,
} from "../view/element-view/index.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";

/** An element's lines as `format` prints them at a lines level: plain,
 *  `width` columns, markdown raw, no links or hint; a command's output
 *  behind its `⤷`. */
export function formatLines(
  element: Element,
  level: LinesLevel,
  width: number,
): readonly string[] {
  const presentationContext: PresentationContext = {
    style: PLAIN_STYLE,
    width,
    markdownTheme: undefined,
    hyperlinks: false,
  };
  // placedUserTurnPart renders through elementView.render too; it adds
  // only the ⤷ placement.
  return element.kind === "userTurnPart"
    ? placedUserTurnPart(element, level, presentationContext)
    : elementView.render(element, level, presentationContext);
}
