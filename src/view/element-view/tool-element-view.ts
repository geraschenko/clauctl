/** A tool call's element view (its result and hook contexts with it)
 *  and a result's apart from its call, both through the call's tool
 *  view. */

import type { ToolElement, ToolResultElement } from "../element/index.ts";
import type { Style } from "../style/index.ts";
import { stopMarkOf } from "./abnormal-stop.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { hookOutputBlock, isAllowFeedback } from "./hook-output-block.ts";
import {
  type ToolRendering,
  resultSummaryHeader,
  type ToolViewContext,
  toolViewFor,
} from "./tool-view/index.ts";
import { renderingBody, type ViewBlock } from "./view-rendering.ts";

function toolViewContextOf(
  element: ToolElement | ToolResultElement,
  style: Style,
): ToolViewContext {
  return { cwd: element.cwd, style, toolName: element.call.name };
}

/** The call's view with its result, then its hook outputs; with allow
 *  feedback it declines coalesced for collapsed (the user's words show). */
export function renderTool(
  element: ToolElement,
  level: ShownLevel,
  style: Style,
): ToolRendering {
  const shownLevel =
    level === "coalesced" && element.hookOutputs.some(isAllowFeedback)
      ? "collapsed"
      : level;
  const rendering = toolViewFor(element.call.name).render(
    element.call.input,
    shownLevel,
    toolViewContextOf(element, style),
    element.result,
  );
  const stopMark = stopMarkOf(element.apiMessageFacts, style)?.text;
  switch (rendering.level) {
    case "coalesced":
      return rendering;
    case "one-line":
      return stopMark === undefined
        ? rendering
        : { ...rendering, header: { ...rendering.header, stopMark } };
    case "collapsed":
    case "expanded":
      return {
        ...rendering,
        header:
          stopMark === undefined
            ? rendering.header
            : { ...rendering.header, stopMark },
        body: [
          ...rendering.body,
          ...element.hookOutputs.map((hookOutput) =>
            hookOutputBlock(hookOutput, style),
          ),
        ],
      };
  }
}

/** The result without repeating its call: the view's `renderResult`, by
 *  default the tree's result row (a result summary header over the
 *  call's rendering's result blocks). */
export function renderToolResult(
  element: ToolResultElement,
  level: ShownLevel,
  style: Style,
): ToolRendering {
  const view = toolViewFor(element.call.name);
  const toolViewContext = toolViewContextOf(element, style);
  if (view.renderResult !== undefined) {
    return view.renderResult(
      element.call.input,
      element.result,
      level,
      toolViewContext,
    );
  }
  const resultBlocks = (shownLevel: ShownLevel): ViewBlock[] =>
    renderingBody(
      view.render(
        element.call.input,
        shownLevel,
        toolViewContext,
        element.result,
      ),
    ).filter((block) => block.kind === "result");
  const header = resultSummaryHeader(element.result);
  // Normalized at the level the view rendered at: a view may decline.
  const rendering = view.render(
    element.call.input,
    level,
    toolViewContext,
    element.result,
  );
  switch (rendering.level) {
    case "coalesced":
      return rendering;
    case "one-line":
      return {
        level: rendering.level,
        header,
        nextLevelShowsMore: resultBlocks("collapsed").some(
          (block) => block.text.trim() !== "",
        ),
      };
    case "collapsed": {
      const body = resultBlocks("collapsed");
      return {
        level: rendering.level,
        header,
        body,
        nextLevelShowsMore: !sameBlocks(body, resultBlocks("expanded")),
      };
    }
    case "expanded":
      return { level: rendering.level, header, body: resultBlocks("expanded") };
  }
}

function sameBlocks(
  left: readonly ViewBlock[],
  right: readonly ViewBlock[],
): boolean {
  return (
    left.length === right.length &&
    left.every((block, index) => block.text === right[index]?.text)
  );
}
