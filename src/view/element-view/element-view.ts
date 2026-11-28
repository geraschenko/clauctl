/** Every element's view: the one `clause` and `render` every sink calls,
 *  dispatching on the element's kind to that kind's view (a tool's by its
 *  call's name). */

import type { MalformedHookOutput } from "../../core/session/hook-output.ts";
import type {
  Element,
  ToolElement,
  ToolResultElement,
} from "../element/index.ts";
import { clipToWidth, oneLineClip, type Style } from "../style/index.ts";
import { stopMarkColumns, stopMarkOf, withStopMark } from "./abnormal-stop.ts";
import { attachmentViewFor } from "./attachment-view/index.ts";
import { compactBoundaryLines } from "./compact-boundary-element-view.ts";
import { controlLines } from "./control-element-view.ts";
import type { LinesLevel } from "./expansion-level.ts";
import {
  hookOutputElementClause,
  hookOutputElementLines,
} from "./hook-output-element-view.ts";
import { noticeLines } from "./notice-element-view.ts";
import { markdownTextView } from "./text-view.ts";
import { thinkingClause, thinkingLines } from "./thinking-element-view.ts";
import {
  toolElementClause,
  toolElementLines,
  toolResultElementLines,
} from "./tool-element-view.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { PresentationContext } from "./presentation-context.ts";
import type { LinesShownElement } from "./shown-element.ts";

/** The elements whose views are not a tool's. */
export type TextElement = Exclude<Element, ToolElement | ToolResultElement>;

export interface ElementView {
  /** The element's clause in a coalesced run; undefined when it gives
   *  none (text, user-turn parts, controls, boundaries, a failed call). */
  clause(element: Element): CoalescedClause | undefined;
  /** The element's lines at its shown level, wrapped or cut to the
   *  context's width, the stop mark on the summary line, the context's
   *  expand hint at the end of the last line when the next level shows
   *  more; a tool's shown hook outputs under it. */
  render(
    shownElement: LinesShownElement,
    presentationContext: PresentationContext,
  ): readonly string[];
}

function clause(element: Element): CoalescedClause | undefined {
  switch (element.kind) {
    case "tool":
    case "toolResult":
      return toolElementClause(element);
    case "thinking":
      return thinkingClause(element);
    case "hookOutput":
      return hookOutputElementClause(element);
    case "attachment":
      return attachmentViewFor(element.type).clause(
        element.payload,
        element.type,
      );
    case "assistantText":
    case "userTurnPart":
    case "compactSummary":
    case "interruptMarker":
    case "compactBoundary":
    case "control":
    case "notice":
    case "other":
      return undefined;
  }
}

function render(
  shownElement: LinesShownElement,
  presentationContext: PresentationContext,
): readonly string[] {
  if ("hookOutputs" in shownElement) {
    return toolElementLines(shownElement, presentationContext);
  }
  const { element, level } = shownElement;
  const { style, width } = presentationContext;
  switch (element.kind) {
    case "toolResult":
      return toolResultElementLines(element, level, presentationContext);
    case "thinking": {
      const stopMark = stopMarkOf(element.apiMessageFacts, style);
      return withStopMark(
        thinkingLines(
          element,
          level,
          stopMarkedContext(presentationContext, level, stopMark),
        ),
        level,
        stopMark,
        true,
        width,
      );
    }
    case "assistantText": {
      const stopMark = stopMarkOf(element.apiMessageFacts, style);
      return withStopMark(
        markdownTextView.render(
          element.text,
          level,
          stopMarkedContext(presentationContext, level, stopMark),
        ),
        level,
        stopMark,
        false,
        width,
      );
    }
    case "userTurnPart":
      return userTurnPartView.render(element.part, level, presentationContext);
    case "attachment":
      return withMalformedMark(
        attachmentViewFor(element.type).render(
          element.payload,
          element.wireTexts,
          level,
          { ...presentationContext, type: element.type },
        ),
        element.malformedHookOutput,
        style,
        width,
      );
    case "hookOutput":
      return hookOutputElementLines(
        element.hookOutput,
        level,
        presentationContext,
      );
    case "compactSummary":
      return markdownTextView.render(element.text, level, presentationContext);
    case "interruptMarker":
      return [style.dim(oneLineClip(element.text, width))];
    case "compactBoundary":
      return compactBoundaryLines(element, presentationContext);
    case "control":
      return controlLines(element, presentationContext);
    case "notice":
      return noticeLines(element, level, presentationContext);
    case "other":
      return [oneLineClip(element.summary, width)];
  }
}

export const elementView: ElementView = { clause, render };

/** The context a view whose lines `withStopMark` marks renders in:
 *  narrower by the mark at one-line, where the mark shares its one line;
 *  above one-line the mark goes on the summary line or a line of its own. */
function stopMarkedContext(
  presentationContext: PresentationContext,
  level: LinesLevel,
  stopMark: string | undefined,
): PresentationContext {
  return level === "one-line"
    ? {
        ...presentationContext,
        width: presentationContext.width - stopMarkColumns(stopMark),
      }
    : presentationContext;
}

/** A malformed hook output's first line begins with a warning naming what
 *  its payload lacks: the SDK drifted from the shape the suite pins. */
function withMalformedMark(
  lines: readonly string[],
  malformedHookOutput: MalformedHookOutput | undefined,
  style: Style,
  width: number,
): readonly string[] {
  if (malformedHookOutput === undefined) {
    return lines;
  }
  const mark = style.warning(
    `[malformed ${malformedHookOutput.type}, expected ${malformedHookOutput.reason}]`,
  );
  const [first = "", ...rest] = lines;
  return [
    clipToWidth(first === "" ? mark : `${mark} ${first}`, width),
    ...rest,
  ];
}
