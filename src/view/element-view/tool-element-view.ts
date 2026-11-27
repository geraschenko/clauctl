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
  resultGlyph,
  type Style,
  withExpandHint,
} from "../style/index.ts";
import { stopMarkColumns, stopMarkOf } from "./abnormal-stop.ts";
import type { LinesLevel } from "./expansion-level.ts";
import { hookOutputElementLines } from "./hook-output-element-view.ts";
import { type ToolViewContext, toolViewFor } from "./tool-view/index.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { PresentationContext } from "./presentation-context.ts";
import type { LinesShownElement } from "./shown-element.ts";

/** A shown tool call: its level and its hook outputs' levels. */
type ShownToolElement = Extract<
  LinesShownElement,
  { readonly element: ToolElement }
>;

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

/** The call's clause (its result's, for a result element); none for a
 *  failed call. */
export function toolElementClause(
  element: ToolElement | ToolResultElement,
): CoalescedClause | undefined {
  return toolViewFor(element.call.name).clause(
    element.call.input,
    element.call.name,
    element.result,
  );
}

/** The call's lines, then its result's paragraphs behind one ⤷, then
 *  its shown hook outputs behind a grey ⤷ each, at their levels. */
export function toolElementLines(
  shownTool: ShownToolElement,
  presentationContext: PresentationContext,
): readonly string[] {
  const { element, level } = shownTool;
  const context = toolViewContextOf(element, presentationContext);
  const { style } = context;
  const shownResult =
    element.result === undefined
      ? undefined
      : preStyledResult(element.result, style);
  const view = toolViewFor(element.call.name);
  const stopMark = stopMarkOf(element.apiMessageFacts, style);
  const call = view.render(
    element.call.input,
    level,
    { ...context, width: context.width - stopMarkColumns(stopMark) },
    shownResult,
  );
  const callLines = withStopMarkLine(call.lines, stopMark);
  const hookLines = shownTool.hookOutputs.flatMap(({ hookOutput, level }) =>
    behindResultGutter(
      hookOutputElementLines(hookOutput, level, {
        ...context,
        width: context.width - RESULT_GUTTER_WIDTH,
      }),
      resultGlyph(style, false),
    ),
  );
  if (level === "one-line") {
    return [
      hinted(
        [callLines[0] ?? ""],
        call.nextLevelShowsMore || context.sinkShowsMoreBelow === true,
        context,
        true,
      )[0] ?? "",
      ...hookLines,
    ];
  }
  const result =
    shownResult === undefined
      ? undefined
      : view.renderResult(element.call.input, shownResult, level, {
          ...context,
          width: context.width - RESULT_GUTTER_WIDTH,
        });
  const glyph = resultGlyphAt(element.result, level, style);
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
    level !== "expanded" &&
      (call.nextLevelShowsMore ||
        result?.nextLevelShowsMore === true ||
        context.sinkShowsMoreBelow === true),
    context,
    !lastBlockIsConversation,
  );
  return [...shownLines, ...hookLines];
}

/** The result without repeating its call: at one-line the call's one-line
 *  rendering with the result (the tree's result row); above it the
 *  result's paragraphs. */
export function toolResultElementLines(
  element: ToolResultElement,
  level: LinesLevel,
  presentationContext: PresentationContext,
): readonly string[] {
  const context = toolViewContextOf(element, presentationContext);
  if (level === "one-line") {
    const call = toolViewFor(element.call.name).render(
      element.call.input,
      level,
      context,
      preStyledResult(element.result, context.style),
    );
    return hinted(call.lines, call.nextLevelShowsMore, context, true);
  }
  return resultParagraphsLines(element, level, context);
}

/** The result's paragraphs at `level`, the first one's gutter left to
 *  the sink. */
function resultParagraphsLines(
  element: ToolResultElement,
  level: "collapsed" | "expanded",
  context: ToolViewContext,
): readonly string[] {
  const result = toolViewFor(element.call.name).renderResult(
    element.call.input,
    preStyledResult(element.result, context.style),
    level,
    { ...context, width: context.width - RESULT_GUTTER_WIDTH },
  );
  const lines = result.paragraphs.flatMap((paragraph, index) =>
    index === 0 ? paragraph.lines : behindResultGutter(paragraph.lines, ""),
  );
  return hinted(
    lines,
    level !== "expanded" && result.nextLevelShowsMore,
    context,
    true,
  );
}

/** The result as its tool view sees it: its text blocks through
 *  `style.preStyled`, since a tool's output can carry its own SGR codes
 *  (a command run with color). Other blocks, and `toolUseResult`, which
 *  views read for fields, not for shown text, stay as sent. */
function preStyledResult(result: ToolResult, style: Style): ToolResult {
  const { content } = result;
  return {
    ...result,
    content:
      typeof content === "string"
        ? style.preStyled(content)
        : content.map((block) =>
            block.type === "text"
              ? { ...block, text: style.preStyled(block.text) }
              : block,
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
    ? withExpandHint(lines, context.expandHint, context.width, mayCut)
    : [...lines];
}
