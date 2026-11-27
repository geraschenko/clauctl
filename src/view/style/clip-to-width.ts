/** Cutting text to a column count without styling bytes: pi-tui's
 *  truncateToWidth adds ANSI resets, which plain text must not get. */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { oneLine, oneLinePrefix } from "../../core/generated/text.ts";

/** `text` in at most `width` columns, ending in `…` when cut; styled
 *  text is cut by pi-tui, which keeps its escapes whole. */
export function clipToWidth(text: string, width: number): string {
  if (visibleWidth(text) <= width) {
    return text;
  }
  return text.includes("\u001b")
    ? truncateToWidth(text, width, "…")
    : `${cutToWidth(text, width - 1)}…`;
}

/** `text` on one line (whitespace runs collapsed) in at most `width`
 *  columns, ending in `…` when cut. Plain text is scanned only as far as
 *  it shows; styled text is collapsed whole, because oneLinePrefix counts
 *  an escape's characters as columns and could end inside one. */
export function oneLineClip(text: string, width: number): string {
  return text.includes("\u001b")
    ? clipToWidth(oneLine(text), width)
    : clipToWidth(oneLinePrefix(text, width + 1), width);
}

/** The longest prefix of `text` within `width` columns. */
function cutToWidth(text: string, width: number): string {
  let prefix = "";
  let used = 0;
  for (const char of text) {
    used += visibleWidth(char);
    if (used > width) {
      break;
    }
    prefix += char;
  }
  return prefix;
}
