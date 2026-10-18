/**
 * The rendering of a tool without a specific view, and the generic forms
 * the specific views delegate to. A separate module (not tool-view.ts) for
 * the same reason as args.ts: views import it at runtime, so it must not
 * be the registry that imports them.
 */

import { countLines } from "../../../core/generated/text.ts";
import { isRecord } from "../../../core/generated/util.ts";
import type { RenderToolResult } from "../../render-types.ts";
import { identifyingArgs, identifyingArgsShowAll } from "./args.ts";
import type { Style } from "../../style.ts";
import type {
  ToolHeader,
  ToolRendering,
  ToolView,
  ToolViewContext,
} from "./tool-view.ts";

/** The collapse rule: one source line → the content; else `N lines`. */
export function collapsedOutputSummary(content: string): string {
  const lineCount = countLines(content);
  return lineCount <= 1 ? content : `${lineCount} lines`;
}

/** A result row's header (a result at "one-line"): success summarized in
 *  `arg` — `ok` for no output, the line itself, else `N lines, B bytes` —
 *  and an error as `error: <first line>` in `outcome`. */
export function resultSummaryHeader(result: RenderToolResult): ToolHeader {
  const content = result.content.replace(/\n+$/, "");
  if (result.isError) {
    const firstLine = content.trim().split("\n")[0] ?? "";
    return { outcome: firstLine === "" ? "error" : `error: ${firstLine}` };
  }
  if (content.trim() === "") {
    return { arg: "ok" };
  }
  const lineCount = countLines(content);
  return lineCount === 1
    ? { arg: content }
    : {
        arg: `${lineCount} lines, ${Buffer.byteLength(result.content, "utf8")} bytes`,
      };
}

/** A "one-line" rendering: the call's header, or the result row's when a
 *  result is given. `collapsedRendering` is the view's own collapsed rendering:
 *  it shows more than a result row when it has the call's description or
 *  arg or a plain block, and more than a pending call's header when it
 *  has any body text. */
export function renderOneLine(
  callHeader: ToolHeader,
  result: RenderToolResult | undefined,
  collapsedRendering: ToolRendering,
): ToolRendering {
  return {
    header: result === undefined ? callHeader : resultSummaryHeader(result),
    body: [],
    nextLevelShowsMore:
      result === undefined
        ? collapsedRendering.body.some((block) => block.text.trim() !== "")
        : collapsedRendering.header.description !== undefined ||
          collapsedRendering.header.arg !== undefined ||
          collapsedRendering.body.some((block) => block.kind === "plain"),
  };
}

/** A "coalesced" rendering: with a settled non-error result, the one-line
 *  rendering plus a clause of amount 1; otherwise (pending, an error) the
 *  view declines with `collapsedRendering`. */
export function renderCoalesced(
  context: ToolViewContext,
  oneLineRendering: ToolRendering,
  result: RenderToolResult | undefined,
  collapsedRendering: ToolRendering,
  phrase: (count: number, style: Style) => string,
): ToolRendering {
  if (result === undefined || result.isError) {
    return collapsedRendering;
  }
  return {
    header: oneLineRendering.header,
    body: [],
    coalescedClause: {
      kind: { kind: "tool", name: context.toolName },
      amount: 1,
      phrase: (amount, style) => phrase(amount ?? 1, style),
    },
    nextLevelShowsMore: true,
  };
}

/** The phrase of a tool without its own: "used Name N times". */
export function usedToolPhrase(toolName: string): (count: number) => string {
  return (count) => `used ${toolName} ${count} time${count === 1 ? "" : "s"}`;
}

function genericCallHeader(args: unknown): ToolHeader {
  // undefined: a result whose call is unknown.
  return args === undefined ||
    (isRecord(args) && Object.keys(args).length === 0)
    ? {}
    : { arg: identifyingArgs(args) };
}

export const defaultToolView: ToolView<unknown> = {
  render(args, level, context, result) {
    const header = genericCallHeader(args);
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        defaultToolView.render(args, "one-line", context, result),
        result,
        defaultToolView.render(args, "collapsed", context, result),
        usedToolPhrase(context.toolName),
      );
    }
    if (level === "one-line") {
      return renderOneLine(
        header,
        result,
        defaultToolView.render(args, "collapsed", context, result),
      );
    }
    const argsJson =
      header.arg === undefined || identifyingArgsShowAll(args)
        ? undefined
        : JSON.stringify(args, null, 2);
    const content = result?.content.trim();
    if (level === "expanded") {
      const text = [argsJson, content]
        .filter((part) => part !== undefined && part !== "")
        .join("\n\n");
      return {
        header,
        body: text === "" ? [] : [{ text, kind: "result" }],
        nextLevelShowsMore: false,
      };
    }
    const contentLineCount = countLines(content ?? "");
    const text =
      result === undefined || content === undefined
        ? undefined
        : result.isError
          ? (content.split("\n")[0] ?? "")
          : collapsedOutputSummary(content);
    return {
      header,
      body: text === undefined ? [] : [{ text, kind: "result" }],
      nextLevelShowsMore: argsJson !== undefined || contentLineCount > 1,
    };
  },
};
