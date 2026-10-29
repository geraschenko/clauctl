import { oneLinePrefix } from "../../core/generated/text.ts";
import type { OtherElement } from "../element/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type { TextRendering } from "./view-rendering.ts";

/** The entry's summary as the header at every level; coalesced declines
 *  to one-line. */
export function renderOther(
  element: OtherElement,
  level: ShownLevel,
  maxChars: number,
): TextRendering {
  const header = oneLinePrefix(element.summary, maxChars);
  switch (level) {
    case "coalesced":
    case "one-line":
      return { level: "one-line", header, nextLevelShowsMore: false };
    case "collapsed":
      return { level, header, body: [], nextLevelShowsMore: false };
    case "expanded":
      return { level, header, body: [] };
  }
}
