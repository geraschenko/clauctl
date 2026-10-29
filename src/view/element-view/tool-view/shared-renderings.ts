/** The generic renderings the tool views delegate to: the collapse rule,
 *  the result row, and the one-line and coalesced forms. */

import { countLines } from "../../../core/generated/text.ts";
import { renderingBody, renderingHeader } from "../view-rendering.ts";
import type {
  ToolHeader,
  ToolPhrases,
  ToolRendering,
  ToolViewContext,
} from "./tool-view.ts";
import type { ToolResult } from "../../element/index.ts";
import { toolResultContentText } from "../../element/index.ts";

/** The collapse rule: one source line → the content; else `N lines`. */
export function collapsedOutputSummary(content: string): string {
  const lineCount = countLines(content);
  return lineCount <= 1 ? content : `${lineCount} lines`;
}

/** A result row's header (a result at "one-line"): success summarized in
 *  `arg` — `ok` for no output, the line itself, else `N lines, B bytes` —
 *  and an error as `error: <first line>` in `outcome`. */
export function resultSummaryHeader(result: ToolResult): ToolHeader {
  const text = toolResultContentText(result.content);
  const content = text.replace(/\n+$/, "");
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
        arg: `${lineCount} lines, ${Buffer.byteLength(text, "utf8")} bytes`,
      };
}

/** A "one-line" rendering: the call's header, or the result row's when a
 *  result is given. `collapsedRendering` is the view's own collapsed rendering:
 *  it shows more than a result row when it has the call's description or
 *  arg or a plain block, and more than a pending call's header when it
 *  has any body text. */
export function renderOneLine(
  callHeader: ToolHeader,
  result: ToolResult | undefined,
  collapsedRendering: ToolRendering,
): ToolRendering {
  const collapsedBody = renderingBody(collapsedRendering);
  const collapsedHeader = renderingHeader(collapsedRendering) ?? {};
  return {
    level: "one-line",
    header: result === undefined ? callHeader : resultSummaryHeader(result),
    nextLevelShowsMore:
      result === undefined
        ? collapsedBody.some((block) => block.text.trim() !== "")
        : collapsedHeader.description !== undefined ||
          collapsedHeader.arg !== undefined ||
          collapsedBody.some((block) => block.kind === "plain"),
  };
}

/** `rendering` with its header replaced (no header at coalesced). */
export function withHeader(
  rendering: ToolRendering,
  header: ToolHeader,
): ToolRendering {
  return rendering.level === "coalesced" ? rendering : { ...rendering, header };
}

/** A "coalesced" rendering: a clause of amount 1, pending without a
 *  result; on an error result the view declines with
 *  `collapsedRendering`. */
export function renderCoalesced(
  context: ToolViewContext,
  result: ToolResult | undefined,
  collapsedRendering: ToolRendering,
  phrases: ToolPhrases,
): ToolRendering {
  if (result?.isError === true) {
    return collapsedRendering;
  }
  const phrase = result === undefined ? phrases.pending : phrases.settled;
  return {
    level: "coalesced",
    coalescedClause: {
      kind: { kind: "tool", name: context.toolName },
      pending: result === undefined,
      amount: 1,
      phrase: (amount, style) => phrase(amount ?? 1, style),
    },
  };
}

/** The phrases of a tool without its own: "used Name N times", "using
 *  Name N times". */
export function usedToolPhrases(toolName: string): ToolPhrases {
  const times = (count: number): string =>
    `${toolName} ${count} time${count === 1 ? "" : "s"}`;
  return {
    settled: (count) => `used ${times(count)}`,
    pending: (count) => `using ${times(count)}`,
  };
}
