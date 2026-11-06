/** A result's gutter: `⤷` and two spaces (or `✗`) before its first line,
 *  a hang of the same width before the rest. */

import { TOOL_RESULT_ERROR_GLYPH, TOOL_RESULT_GLYPH } from "./glyphs.ts";
import type { Style } from "./style.ts";

/** Columns a result gutter takes. */
export const RESULT_GUTTER_WIDTH = 3;

/** The gutter before a result's later lines. */
export const RESULT_HANG = " ".repeat(RESULT_GUTTER_WIDTH);

/** The gutter before a result's first line, styled: a red `✗` for an
 *  error, else a grey `⤷`. */
export function resultGlyph(style: Style, isError: boolean): string {
  return isError
    ? style.error(`${TOOL_RESULT_ERROR_GLYPH}  `)
    : style.grey(`${TOOL_RESULT_GLYPH}  `);
}

/** `lines` behind the gutter: `glyph` (already styled, followed by its
 *  spaces) before the first, the hang before the rest; `glyph` "" hangs
 *  every line. */
export function behindResultGutter(
  lines: readonly string[],
  glyph: string,
): string[] {
  return lines.map((line, index) =>
    index === 0 && glyph !== "" ? `${glyph}${line}` : `${RESULT_HANG}${line}`,
  );
}
