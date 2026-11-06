/** A block of text's visual lines: wrapped or cut to a capacity. */

import { truncateToVisualLines } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { clipToWidth } from "./clip-to-width.ts";

/** `text`'s visual lines in `capacity` columns: wrapped, or each source
 *  line cut (`truncate`). A source line's wrapped continuations keep its
 *  leading whitespace. */
export function blockTextLines(
  text: string,
  capacity: number,
  layout: "wrap" | "truncate",
): BlockLines {
  let didCut = false;
  const visualLines = text.split("\n").flatMap((sourceLine) => {
    const leading = /^[ \t]*/.exec(sourceLine)?.[0] ?? "";
    const hanging = leading.length < capacity / 2 ? leading : "";
    if (layout === "truncate") {
      const room = Math.max(1, capacity) - hanging.length;
      const rest = sourceLine.slice(hanging.length);
      if (visibleWidth(rest) <= room) {
        return [hanging + rest];
      }
      didCut = true;
      return [hanging + clipToWidth(rest, room)];
    }
    const wrapped = truncateToVisualLines(
      sourceLine.slice(hanging.length),
      Number.MAX_SAFE_INTEGER,
      Math.max(1, capacity) - hanging.length,
      0,
    ).visualLines;
    // Wrapping pads to the width; unpadded, an expand hint fits beside it.
    return (wrapped.length === 0 ? [""] : wrapped).map(
      (line) => hanging + line.trimEnd(),
    );
  });
  return { lines: visualLines, didCut };
}

/** A block's drawn lines; `didCut`: a line lost text to the width. */
export interface BlockLines {
  readonly lines: string[];
  readonly didCut: boolean;
}
