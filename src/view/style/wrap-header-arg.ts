/** Claude's word wrap for a call's argument and a prompt's text. */

import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";

/**
 * Word-wrap `text` (claude's header wrap: break at embedded newlines and
 * whitespace, hard-break overlong words) into at most `maxLines` visual
 * lines; `truncated` reports whether content remains beyond them.
 */
export function wrapHeaderArg(
  text: string,
  firstCapacity: number,
  continuationCapacity: number,
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  let current = "";
  const push = (): boolean => {
    if (lines.length === maxLines) {
      return false;
    }
    lines.push(current);
    current = "";
    return true;
  };
  const capacity = (): number =>
    Math.max(1, lines.length === 0 ? firstCapacity : continuationCapacity);
  for (const [index, sourceLine] of text.split("\n").entries()) {
    if (index > 0 && !push()) {
      return { lines, truncated: true };
    }
    for (const word of sourceLine.split(" ")) {
      let rest = word;
      for (;;) {
        const cap = capacity();
        const candidate = current === "" ? rest : `${current} ${rest}`;
        if (visibleWidth(candidate) <= cap) {
          current = candidate;
          break;
        }
        if (current === "") {
          // A word longer than the whole line: hard-break it at a grapheme
          // boundary, at least one grapheme so a too-wide one still moves on.
          const fitted = sliceByColumn(rest, 0, cap, true);
          current =
            fitted === ""
              ? ([
                  ...new Intl.Segmenter(undefined, {
                    granularity: "grapheme",
                  }).segment(rest),
                ][0]?.segment ?? "")
              : fitted;
          rest = rest.slice(current.length);
        }
        // Flush the full line; the loop retries `rest` on the next one.
        if (!push()) {
          return { lines, truncated: true };
        }
      }
    }
  }
  if (current !== "" && !push()) {
    return { lines, truncated: true };
  }
  return { lines, truncated: false };
}
