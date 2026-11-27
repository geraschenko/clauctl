/** The public `ToolView` of a layoutRendering view: its layoutRendering as the call's lines
 *  and the result's paragraphs. */

import { blockTextLines, PLAIN_STYLE } from "../../style/index.ts";
import type { LinesLevel } from "../expansion-level.ts";
import type { ToolResult } from "../../element/index.ts";
import { conversationLines } from "../text-view.ts";
import { callLines } from "./call-lines.ts";
import type {
  CallLines,
  ResultParagraph,
  ResultPartRendering,
  ToolBlock,
  ToolLayoutRendering,
  ToolLayoutView,
  ToolView,
  ToolViewContext,
} from "./tool-view.ts";

/** Columns call detail hangs beneath the call line (claude's 5-column
 *  result hang, less the 2-column gutter). */
const CALL_DETAIL_INDENT = 3;

/** A context for reading a layoutRendering's header outside any presentation. */
function headerOnlyContext(cwd: string | undefined): ToolViewContext {
  return {
    style: PLAIN_STYLE,
    width: Number.MAX_SAFE_INTEGER,
    markdownTheme: undefined,
    hyperlinks: false,
    cwd,
    toolName: "",
  };
}

export function toolViewOfLayout<A>(view: ToolLayoutView<A>): ToolView<A> {
  return {
    clause: (args, toolName, result) => view.clause(args, toolName, result),
    render: (args, level, context, result) =>
      renderCall(view, args, level, context, result),
    renderResult: (args, result, level, context) =>
      renderResultParagraphs(view, args, result, level, context),
    callArg(args, cwd) {
      const layoutRendering = view.render(
        args,
        "collapsed",
        headerOnlyContext(cwd),
      );
      return layoutRendering.header.arg;
    },
    ...(view.hiddenWhilePending && { hiddenWhilePending: true as const }),
  };
}

function renderCall<A>(
  view: ToolLayoutView<A>,
  args: A,
  level: LinesLevel,
  context: ToolViewContext,
  result: ToolResult | undefined,
): CallLines {
  const layoutRendering = view.render(args, level, context, result);
  const { header } = layoutRendering;
  const isError = result?.isError === true;
  if (layoutRendering.level === "one-line") {
    const call = callLines(header, "one-line", context, isError);
    return {
      lines: [call.lines[0] ?? ""],
      nextLevelShowsMore: layoutRendering.nextLevelShowsMore || call.didCut,
    };
  }
  const call = callLines(header, layoutRendering.level, context, isError);
  const hang = " ".repeat(CALL_DETAIL_INDENT);
  const details = layoutRendering.body
    .filter((block) => block.part === "call")
    .map((block) =>
      blockLinesAt(block, layoutRendering.level, {
        ...context,
        width: context.width - CALL_DETAIL_INDENT,
      }),
    );
  return {
    lines: [
      ...call.lines,
      ...details.flatMap((detail) => detail.lines.map((line) => hang + line)),
    ],
    nextLevelShowsMore:
      (layoutRendering.level === "collapsed" &&
        layoutRendering.nextLevelShowsMore) ||
      call.didCut ||
      details.some((detail) => detail.didCut),
  };
}

function renderResultParagraphs<A>(
  view: ToolLayoutView<A>,
  args: A,
  result: ToolResult,
  level: Exclude<LinesLevel, "one-line">,
  context: ToolViewContext,
): ResultPartRendering {
  const layoutRendering = view.render(args, level, context, result);
  switch (layoutRendering.level) {
    case "one-line":
      return { level, paragraphs: [], nextLevelShowsMore: false };
    case "collapsed":
    case "expanded":
      return layoutResultParagraphs(layoutRendering, result, context);
  }
}

/** The result's paragraphs of a layoutRendering with a body: its blocks but the
 *  call's, laid out at the context's width, error-red below expanded on
 *  an error result. */
function layoutResultParagraphs(
  layoutRendering: Extract<
    ToolLayoutRendering,
    { level: "collapsed" | "expanded" }
  >,
  result: ToolResult,
  context: ToolViewContext,
): ResultPartRendering {
  const errorText = result.isError && layoutRendering.level !== "expanded";
  let didCut = false;
  const paragraphs = layoutRendering.body.flatMap(
    (block): ResultParagraph[] => {
      if (block.part === "call") {
        return [];
      }
      const laidOut = blockLinesAt(block, layoutRendering.level, context);
      didCut ||= laidOut.didCut;
      const lines = laidOut.lines.length === 0 ? [""] : laidOut.lines;
      return [
        {
          part: block.part,
          lines:
            block.part === "result" && errorText
              ? lines.map((line) => context.style.error(line))
              : lines,
          ...(block.isConversation === true && {
            isConversation: true as const,
          }),
        },
      ];
    },
  );
  return {
    level: layoutRendering.level,
    paragraphs,
    nextLevelShowsMore:
      (layoutRendering.level === "collapsed" &&
        layoutRendering.nextLevelShowsMore) ||
      didCut,
  };
}

/** A block's lines in the context's width: markdown rendered and a
 *  user's words wrapped (`conversationLines`), neither cut; other text cut
 *  at collapsed, wrapped at expanded. */
function blockLinesAt(
  block: ToolBlock,
  level: "collapsed" | "expanded",
  context: ToolViewContext,
): { readonly lines: readonly string[]; readonly didCut: boolean } {
  if (block.isMarkdown === true || block.isConversation === true) {
    return {
      lines: conversationLines(
        block.text,
        block.isMarkdown === true ? "markdown" : "plain",
        context,
      ),
      didCut: false,
    };
  }
  return blockTextLines(
    block.text,
    Math.max(1, context.width),
    level === "expanded" ? "wrap" : "truncate",
  );
}
