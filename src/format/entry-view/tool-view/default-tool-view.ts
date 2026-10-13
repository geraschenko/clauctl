/**
 * The rendering of a tool without a specific view, and the generic forms
 * the specific views delegate to. A separate module (not tool-view.ts) for
 * the same reason as args.ts: views import it at runtime, so it must not
 * be the registry that imports them.
 */

import { countLines } from "../../../core/generated/text.ts";
import { isRecord } from "../../../core/generated/util.ts";
import type { RenderToolResult } from "../../render-types.ts";
import { identifyingArgs } from "./args.ts";
import type {
  BodyLevel,
  ToolBlock,
  ToolView,
  ToolViewContext,
} from "./tool-view.ts";

/** The collapse rule: one source line → the content; else `N lines`,
 *  followed by the expand hint when there is one. Plain text — the hint is
 *  not dimmed (a block's text is rendered uniformly). */
export function collapsedOutputSummary(
  content: string,
  expandHint: string | undefined,
): string {
  const lineCount = countLines(content);
  if (lineCount <= 1) {
    return content;
  }
  return expandHint === undefined
    ? `${lineCount} lines`
    : `${lineCount} lines ${expandHint}`;
}

/** A collapsed error: its first line, followed by the expand hint when
 *  more lines are hidden. */
function collapsedError(
  content: string,
  expandHint: string | undefined,
): string {
  const [firstLine = "", ...rest] = content.split("\n");
  // TDC: if we truncate in the TUI on "collapsed", then the expand hint will get truncated, which is no good. This suggests that the expand hint should actually be part of the truncation logic: truncate the line so that there's room for the expand hint. This seems better, since it means that we don't have to pass the expand hint down to the tool view.
  return rest.length === 0 || expandHint === undefined
    ? firstLine
    : `${firstLine} ${expandHint}`;
}

export const defaultToolView: ToolView<unknown> = {
  header(args) {
    // undefined: a result whose call is unknown.
    return args === undefined ||
      (isRecord(args) && Object.keys(args).length === 0)
      ? {}
      : { arg: identifyingArgs(args) };
  },
  body(args, level, context, result) {
    if (level === "expanded") {
      const text = [JSON.stringify(args, null, 2), result?.content.trim()]
        .filter((part) => part !== undefined && part !== "")
        .join("\n\n");
      return [{ text, kind: "result" }];
    }
    if (result === undefined) {
      return [];
    }
    const content = result.content.trim();
    const text = result.isError
      ? collapsedError(content, context.expandHint)
      : collapsedOutputSummary(content, context.expandHint);
    return [{ text, kind: "result" }];
  },
};

/** A view's body when it has its own collapsed `summary`: collapsed is the
 *  summary, expanded the summary followed by the generic expanded body, so
 *  the summary's information survives expansion. An undefined summary (the
 *  view cannot read its result) falls back to the generic body. */
export function summarizedBody(
  summary: string | undefined,
  args: unknown,
  level: BodyLevel,
  context: ToolViewContext,
  result: RenderToolResult | undefined,
): ToolBlock[] {
  if (summary === undefined) {
    return defaultToolView.body(args, level, context, result);
  }
  const summaryBlock: ToolBlock = { text: summary, kind: "result" };
  return level === "collapsed"
    ? [summaryBlock]
    : [summaryBlock, ...defaultToolView.body(args, level, context, result)];
}
