/** Every element's view: the one `render` every sink calls, dispatching
 *  on the element's kind to that kind's view (a tool's by its call's
 *  name). */

import type { MalformedHookOutput } from "../../core/session/hook-output.ts";
import type {
  Element,
  ToolElement,
  ToolResultElement,
} from "../element/index.ts";
import { clipToWidth, oneLineClip, type Style } from "../style/index.ts";
import { stopMarkColumns, stopMarkOf, withStopMark } from "./abnormal-stop.ts";
import { attachmentViewFor } from "./attachment-view/index.ts";
import { renderCompactBoundary } from "./compact-boundary-element-view.ts";
import { renderControl } from "./control-element-view.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { renderHookOutput } from "./hook-output-element-view.ts";
import { markdownTextView, plainTextView } from "./text-view.ts";
import { renderThinking } from "./thinking-element-view.ts";
import { renderTool, renderToolResult } from "./tool-element-view.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
import {
  type PresentationContext,
  singleLineRendering,
  type ElementRendering,
} from "./element-rendering.ts";

/** The elements whose views are not a tool's. */
export type TextElement = Exclude<Element, ToolElement | ToolResultElement>;

export interface ElementView {
  render(
    element: Element,
    level: ShownLevel,
    presentationContext: PresentationContext,
  ): ElementRendering;
}

function render(
  element: Element,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ElementRendering {
  const { style, width } = presentationContext;
  switch (element.kind) {
    case "tool":
      return renderTool(element, level, presentationContext);
    case "toolResult":
      return renderToolResult(element, level, presentationContext);
    case "thinking": {
      const stopMark = stopMarkOf(element.apiMessageFacts, style);
      return withStopMark(
        renderThinking(
          element,
          level,
          stopMarkedContext(presentationContext, level, stopMark),
        ),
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
      return renderHookOutput(element, level, presentationContext);
    case "compactSummary":
      return plainTextView.render(element.text, level, presentationContext);
    case "interruptMarker":
      return singleLineRendering(oneLineClip(element.text, width), level);
    case "compactBoundary":
      return renderCompactBoundary(element, level, presentationContext);
    case "control":
      return renderControl(element, level, presentationContext);
    case "other":
      return singleLineRendering(oneLineClip(element.summary, width), level);
  }
}

export const elementView: ElementView = { render };

/** The context a view whose rendering `withStopMark` marks renders in:
 *  narrower by the mark where the mark shares its one line (one-line, and
 *  coalesced, which a text view declines with its one-line rendering);
 *  above one-line the mark goes on the summary line or a line of its own. */
function stopMarkedContext(
  presentationContext: PresentationContext,
  level: ShownLevel,
  stopMark: string | undefined,
): PresentationContext {
  return level === "one-line" || level === "coalesced"
    ? {
        ...presentationContext,
        width: presentationContext.width - stopMarkColumns(stopMark),
      }
    : presentationContext;
}

/** A malformed hook output's first line begins with a warning naming what
 *  its payload lacks: the SDK drifted from the shape the suite pins. */
function withMalformedMark(
  rendering: ElementRendering,
  malformedHookOutput: MalformedHookOutput | undefined,
  style: Style,
  width: number,
): ElementRendering {
  if (malformedHookOutput === undefined || rendering.level === "coalesced") {
    return rendering;
  }
  const mark = style.warning(
    `[malformed ${malformedHookOutput.type}, expected ${malformedHookOutput.reason}]`,
  );
  const [first = "", ...rest] = rendering.lines;
  const marked = clipToWidth(first === "" ? mark : `${mark} ${first}`, width);
  return rendering.level === "one-line"
    ? { level: "one-line", lines: [marked] }
    : { level: rendering.level, lines: [marked, ...rest] };
}
