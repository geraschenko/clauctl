/** Every element's view: the one `render` every sink calls, dispatching
 *  on the element's kind to that kind's view (a tool's by its call's
 *  name). */

import type { MalformedHookOutput } from "../../core/session/hook-output.ts";
import type {
  Element,
  ToolElement,
  ToolResultElement,
} from "../element/index.ts";
import type { Style } from "../style/index.ts";
import { stopMarkOf, withStopMark } from "./abnormal-stop.ts";
import { attachmentViewFor } from "./attachment-view/index.ts";
import { renderCompactBoundary } from "./compact-boundary-element-view.ts";
import { renderControl } from "./control-element-view.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { renderHookOutput } from "./hook-output-element-view.ts";
import { renderInterruptMarker } from "./interrupt-marker-element-view.ts";
import { renderOther } from "./other-element-view.ts";
import { markdownTextView, plainTextView } from "./text-view.ts";
import { renderThinking } from "./thinking-element-view.ts";
import { renderTool, renderToolResult } from "./tool-element-view.ts";
import type { ToolRendering } from "./tool-view/index.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
import type { TextRendering } from "./view-rendering.ts";

/** What a presentation decides about rendering besides the level. */
export interface PresentationContext {
  readonly style: Style;
  /** Bounds text views' one-line header scans (Infinity: the sink cuts;
   *  `format`: DEFAULT_FORMAT_WIDTH). Tool lines are cut by the sink. */
  readonly maxChars: number;
}

/** The elements whose views render a text header. */
export type TextElement = Exclude<Element, ToolElement | ToolResultElement>;

export interface ElementView {
  render(
    element: ToolElement | ToolResultElement,
    level: ShownLevel,
    presentationContext: PresentationContext,
  ): ToolRendering;
  render(
    element: TextElement,
    level: ShownLevel,
    presentationContext: PresentationContext,
  ): TextRendering;
  render(
    element: Element,
    level: ShownLevel,
    presentationContext: PresentationContext,
  ): ToolRendering | TextRendering;
}

// An overloaded function declaration: an arrow or method literal
// returning the union does not satisfy the narrower overloads.
function render(
  element: ToolElement | ToolResultElement,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ToolRendering;
function render(
  element: TextElement,
  level: ShownLevel,
  presentationContext: PresentationContext,
): TextRendering;
function render(
  element: Element,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ToolRendering | TextRendering;
function render(
  element: Element,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ToolRendering | TextRendering {
  switch (element.kind) {
    case "tool":
      return renderTool(element, level, presentationContext.style);
    case "toolResult":
      return renderToolResult(element, level, presentationContext.style);
    case "thinking":
      return withStopMark(
        renderThinking(element, level, presentationContext.style),
        element.apiMessageFacts,
        presentationContext.style,
      );
    case "assistantText": {
      const stopMark = stopMarkOf(
        element.apiMessageFacts,
        presentationContext.style,
      );
      return withStopMark(
        markdownTextView.render(element.text, level, {
          maxChars: presentationContext.maxChars - (stopMark?.width ?? 0),
        }),
        element.apiMessageFacts,
        presentationContext.style,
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
          { maxChars: presentationContext.maxChars, type: element.type },
        ),
        element.malformedHookOutput,
        presentationContext.style,
      );
    case "hookOutput":
      return renderHookOutput(
        element,
        level,
        presentationContext.style,
        presentationContext.maxChars,
      );
    case "compactSummary":
      return plainTextView.render(element.text, level, presentationContext);
    case "interruptMarker":
      return renderInterruptMarker(
        element,
        level,
        presentationContext.maxChars,
      );
    case "compactBoundary":
      return renderCompactBoundary(
        element,
        level,
        presentationContext.maxChars,
      );
    case "control":
      return renderControl(element, level, presentationContext.maxChars);
    case "other":
      return renderOther(element, level, presentationContext.maxChars);
  }
}

export const elementView: ElementView = { render };

/** A malformed hook output's header begins with a warning naming what its
 *  payload lacks: the SDK drifted from the shape the suite pins. */
function withMalformedMark(
  rendering: TextRendering,
  malformedHookOutput: MalformedHookOutput | undefined,
  style: Style,
): TextRendering {
  if (malformedHookOutput === undefined || rendering.level === "coalesced") {
    return rendering;
  }
  const mark = style.warning(
    `[malformed ${malformedHookOutput.type}, expected ${malformedHookOutput.reason}]`,
  );
  return {
    ...rendering,
    header:
      rendering.header === undefined || rendering.header === ""
        ? mark
        : `${mark} ${rendering.header}`,
  };
}
