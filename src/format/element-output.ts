/** An element as `format` prints it. */

import type { Element } from "../view/element/index.ts";
import {
  type CoalescedClause,
  EXPANSION_LEVELS,
  elementView,
  type LinesLevel,
  placedUserTurnPart,
  type PresentationContext,
  type ShownLevel,
} from "../view/element-view/index.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";

/** An element at a level as `format` prints it: its clause, or its lines
 *  at the level its view rendered at. */
export type ElementOutput =
  | { readonly kind: "clause"; readonly clause: CoalescedClause }
  | {
      readonly kind: "lines";
      readonly level: LinesLevel;
      readonly lines: readonly string[];
    };

/** `format`'s presentation: plain, `width` columns, markdown raw, no
 *  links or hint. */
function formatContext(width: number): PresentationContext {
  return {
    style: PLAIN_STYLE,
    width,
    markdownTheme: undefined,
    hyperlinks: false,
  };
}

/** Throws when the view renders below `level` (a broken view). */
export function elementOutput(
  element: Element,
  level: LinesLevel,
  width: number,
): ElementOutput & { readonly kind: "lines" };
export function elementOutput(
  element: Element,
  level: ShownLevel,
  width: number,
): ElementOutput;
export function elementOutput(
  element: Element,
  level: ShownLevel,
  width: number,
): ElementOutput {
  const context = formatContext(width);
  const rendering =
    element.kind === "userTurnPart"
      ? placedUserTurnPart(element.part, level, context)
      : elementView.render(element, level, context);
  const output: ElementOutput =
    rendering.level === "coalesced"
      ? { kind: "clause", clause: rendering.coalescedClause }
      : { kind: "lines", level: rendering.level, lines: rendering.lines };
  const renderedLevel = output.kind === "clause" ? "coalesced" : output.level;
  if (
    EXPANSION_LEVELS.indexOf(renderedLevel) < EXPANSION_LEVELS.indexOf(level)
  ) {
    throw new Error(
      `${element.kind} view rendered at ${renderedLevel}, below ${level}`,
    );
  }
  return output;
}
