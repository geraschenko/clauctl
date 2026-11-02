/** An element as `format` prints it. */

import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import { truncateText } from "../core/generated/text.ts";
import type { Element } from "../view/element/index.ts";
import {
  type CoalescedClause,
  EXPANSION_LEVELS,
  elementView,
  type HeaderedLevel,
  type PresentationContext,
  renderingBody,
  renderingHeader,
  renderingLines,
  type ShownLevel,
  thinkingSummary,
} from "../view/element-view/index.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";
import { toolRenderingLines } from "./tool-text.ts";

/** An element at a level as `format` prints it: its clause, or its lines
 *  at the level its view rendered at. */
export type ElementOutput =
  | { readonly kind: "clause"; readonly clause: CoalescedClause }
  | {
      readonly kind: "lines";
      readonly level: HeaderedLevel;
      readonly lines: string[];
    };

const FORMAT_CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  maxChars: DEFAULT_FORMAT_WIDTH,
};

/** Throws when the view renders below `level` (a broken view). */
export function elementOutput(
  element: Element,
  level: HeaderedLevel,
  maxToolArgChars: number,
): ElementOutput & { readonly kind: "lines" };
export function elementOutput(
  element: Element,
  level: ShownLevel,
  maxToolArgChars: number,
): ElementOutput;
export function elementOutput(
  element: Element,
  level: ShownLevel,
  maxToolArgChars: number,
): ElementOutput {
  const output = renderOutput(element, level, maxToolArgChars);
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

function renderOutput(
  element: Element,
  level: ShownLevel,
  maxToolArgChars: number,
): ElementOutput {
  switch (element.kind) {
    case "tool":
    case "toolResult": {
      const rendering = elementView.render(element, level, FORMAT_CONTEXT);
      if (rendering.level === "coalesced") {
        return { kind: "clause", clause: rendering.coalescedClause };
      }
      return linesOutput(
        rendering.level,
        toolRenderingLines(
          element.call.name,
          rendering,
          maxToolArgChars,
          element.result?.isError === true,
        ),
      );
    }
    case "thinking": {
      const rendering = elementView.render(element, level, FORMAT_CONTEXT);
      if (rendering.level === "coalesced") {
        return { kind: "clause", clause: rendering.coalescedClause };
      }
      return linesOutput(rendering.level, [
        thinkingSummary(renderingHeader(rendering)),
        ...renderingLines(undefined, renderingBody(rendering)),
      ]);
    }
    case "assistantText":
    case "userTurnPart":
    case "interruptMarker":
    case "attachment":
    case "hookAdditionalContext":
    case "compactSummary":
    case "compactBoundary":
    case "control":
    case "other": {
      const rendering = elementView.render(element, level, FORMAT_CONTEXT);
      if (rendering.level === "coalesced") {
        return { kind: "clause", clause: rendering.coalescedClause };
      }
      const header = renderingHeader(rendering);
      // Views give a header as a oneLinePrefix; the sink cuts it.
      return linesOutput(
        rendering.level,
        renderingLines(
          header === undefined
            ? undefined
            : truncateText(header, FORMAT_CONTEXT.maxChars),
          renderingBody(rendering),
        ),
      );
    }
  }
}

function linesOutput(level: HeaderedLevel, lines: string[]): ElementOutput {
  return { kind: "lines", level, lines };
}
