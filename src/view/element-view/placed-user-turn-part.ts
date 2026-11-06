/** A user-turn part as a transcript places it: a command's output is a
 *  result to its command. */

import type { UserTurnPart } from "../element/index.ts";
import {
  behindResultGutter,
  RESULT_GUTTER_WIDTH,
  resultGlyph,
} from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "./element-rendering.ts";

/** A command's output behind a grey `⤷`; every other part, and a
 *  declined clause, as its view renders it. */
export function placedUserTurnPart(
  part: UserTurnPart,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ElementRendering {
  switch (part.kind) {
    case "prompt":
    case "slashCommand":
    case "bashInput":
    case "contextTag":
      return userTurnPartView.render(part, level, presentationContext);
    case "slashCommandOutput":
    case "bashOutput":
      return placedOutput(part, level, presentationContext);
  }
}

/** A command's output behind a grey `⤷`. */
function placedOutput(
  part: Extract<UserTurnPart, { kind: "slashCommandOutput" | "bashOutput" }>,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ElementRendering {
  const rendering = userTurnPartView.render(part, level, {
    ...presentationContext,
    width: presentationContext.width - RESULT_GUTTER_WIDTH,
  });
  switch (rendering.level) {
    case "coalesced":
      return rendering;
    case "one-line":
      return {
        level: rendering.level,
        lines: [
          `${resultGlyph(presentationContext.style, false)}${rendering.lines[0]}`,
        ],
      };
    case "collapsed":
    case "expanded":
      return {
        level: rendering.level,
        lines: behindResultGutter(
          rendering.lines,
          resultGlyph(presentationContext.style, false),
        ),
      };
  }
}
