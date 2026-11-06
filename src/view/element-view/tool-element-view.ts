/** A tool call's element view (its result and hook outputs with it) and a
 *  result's apart from its call, both through the call's tool view. The
 *  only place a call joins its result and hook outputs. */

import type {
  ToolElement,
  ToolResult,
  ToolResultElement,
} from "../element/index.ts";
import {
  behindResultGutter,
  RESULT_GUTTER_WIDTH,
  RESULT_HANG,
  resultGlyph,
  type Style,
  withExpandHint,
} from "../style/index.ts";
import { stopMarkColumns, stopMarkOf } from "./abnormal-stop.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { hookOutputLines, isAllowFeedback } from "./hook-output-block.ts";
import { type ToolViewContext, toolViewFor } from "./tool-view/index.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "./element-rendering.ts";

function toolViewContextOf(
  element: ToolElement | ToolResultElement,
  presentationContext: PresentationContext,
): ToolViewContext {
  return {
    ...presentationContext,
    cwd: element.cwd,
    toolName: element.call.name,
  };
}

/** The call's lines, then its result's paragraphs behind one ⤷, then
 *  its hook outputs behind a grey ⤷ each; with allow feedback it declines
 *  coalesced and one-line for collapsed (the user's words show). */
export function renderTool(
  element: ToolElement,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ElementRendering {
  const context = toolViewContextOf(element, presentationContext);
  const { style } = context;
  const shownLevel =
    (level === "coalesced" || level === "one-line") &&
    element.hookOutputs.some(isAllowFeedback)
      ? "collapsed"
      : level;
  const view = toolViewFor(element.call.name);
  const stopMark = stopMarkOf(element.apiMessageFacts, style);
  const call = view.render(
    element.call.input,
    shownLevel,
    { ...context, width: context.width - stopMarkColumns(stopMark) },
    element.result,
  );
  const callRendering = call.rendering;
  if (callRendering.level === "coalesced") {
    return callRendering;
  }
  const callLines = withStopMarkLine(callRendering.lines, stopMark);
  if (callRendering.level === "one-line") {
    return {
      level: "one-line",
      lines: [
        hinted(
          [callLines[0] ?? ""],
          call.nextLevelShowsMore,
          context,
          true,
        )[0] ?? "",
      ],
    };
  }
  const result =
    element.result === undefined
      ? undefined
      : view.renderResult(
          element.call.input,
          element.result,
          callRendering.level,
          {
            ...context,
            width: context.width - RESULT_GUTTER_WIDTH,
          },
        );
  const glyph = resultGlyphAt(element.result, callRendering.level, style);
  const resultLines = (result?.paragraphs ?? []).flatMap((paragraph, index) =>
    behindResultGutter(
      paragraph.lines,
      index === 0 && paragraph.part === "result" ? glyph : "",
    ),
  );
  const lastBlockIsConversation =
    result?.paragraphs.at(-1)?.isConversation === true;
  const shownLines = hinted(
    [...callLines, ...resultLines],
    callRendering.level !== "expanded" &&
      (call.nextLevelShowsMore || result?.nextLevelShowsMore === true),
    context,
    !lastBlockIsConversation,
  );
  const hookLines = element.hookOutputs.flatMap((hookOutput) =>
    behindResultGutter(
      hookOutputLines(
        hookOutput,
        style,
        context.width - RESULT_GUTTER_WIDTH,
      ).map((line) => style.grey(line)),
      resultGlyph(style, false),
    ),
  );
  return { level: callRendering.level, lines: [...shownLines, ...hookLines] };
}

/** The result without repeating its call: at one-line the call's one-line
 *  rendering with the result (the tree's result row); above it, or when
 *  the view declines coalesced, the result's paragraphs. */
export function renderToolResult(
  element: ToolResultElement,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ElementRendering {
  const context = toolViewContextOf(element, presentationContext);
  const view = toolViewFor(element.call.name);
  if (level === "coalesced" || level === "one-line") {
    const call = view.render(
      element.call.input,
      level,
      context,
      element.result,
    );
    switch (call.rendering.level) {
      case "coalesced":
        return call.rendering;
      case "one-line":
        return {
          level: "one-line",
          lines: hinted(
            call.rendering.lines,
            call.nextLevelShowsMore,
            context,
            true,
          ) as [string],
        };
      case "collapsed":
      case "expanded":
        return resultParagraphsRendering(
          element,
          call.rendering.level,
          context,
        );
    }
  }
  return resultParagraphsRendering(element, level, context);
}

/** The result's paragraphs at `level`, the first one's gutter left to
 *  the sink. */
function resultParagraphsRendering(
  element: ToolResultElement,
  level: "collapsed" | "expanded",
  context: ToolViewContext,
): ElementRendering {
  const result = toolViewFor(element.call.name).renderResult(
    element.call.input,
    element.result,
    level,
    { ...context, width: context.width - RESULT_GUTTER_WIDTH },
  );
  const lines = result.paragraphs.flatMap((paragraph, index) =>
    index === 0 ? paragraph.lines : behindResultGutter(paragraph.lines, ""),
  );
  return {
    level: result.level,
    lines: hinted(
      lines,
      result.level !== "expanded" && result.nextLevelShowsMore,
      context,
      true,
    ),
  };
}

/** A result paragraph's glyph: `✗` for an error result below expanded
 *  (the expanded error shows its text plain), else `⤷`. */
function resultGlyphAt(
  result: ToolResult | undefined,
  level: "collapsed" | "expanded",
  style: Style,
): string {
  return resultGlyph(style, result?.isError === true && level !== "expanded");
}

/** The call's lines behind the stop mark: the mark before the first,
 *  the rest indented by its width. */
function withStopMarkLine(
  lines: readonly string[],
  stopMark: string | undefined,
): readonly string[] {
  if (stopMark === undefined) {
    return lines;
  }
  return lines.map((line, index) =>
    index === 0
      ? `${stopMark} ${line}`
      : `${" ".repeat(stopMarkColumns(stopMark))}${line}`,
  );
}

/** `lines` with the context's expand hint on the last one when the next
 *  level shows more. */
function hinted(
  lines: readonly string[],
  nextLevelShowsMore: boolean,
  context: PresentationContext,
  mayCut: boolean,
): string[] {
  return nextLevelShowsMore
    ? withExpandHint(
        lines,
        context.expandHint,
        context.width,
        mayCut,
        RESULT_HANG,
      )
    : [...lines];
}
