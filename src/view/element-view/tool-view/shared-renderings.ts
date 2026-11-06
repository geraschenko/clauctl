/** The generic renderings the tool views delegate to: the collapse rule,
 *  the result row, and the one-line and coalesced forms. */

import { countLines } from "../../../core/generated/text.ts";
import type {
  ToolBlock,
  ToolHeader,
  ToolPhrases,
  ToolLayoutRendering,
  ToolViewContext,
} from "./tool-view.ts";
import type { ToolResult } from "../../element/index.ts";
import { toolResultContentText } from "../../element/index.ts";

/** The collapse rule: one source line → the content; else `N lines`. */
export function collapsedOutputSummary(content: string): string {
  const lineCount = countLines(content);
  return lineCount <= 1 ? content : `${lineCount} lines`;
}

/** A result's one-line outcome: `ok` for no output, the line itself,
 *  else `N lines, B bytes`; an error as `error: <first line>`. */
export function resultOutcome(result: ToolResult): string {
  const text = toolResultContentText(result.content);
  const content = text.replace(/\n+$/, "");
  if (result.isError) {
    const firstLine = content.trim().split("\n")[0] ?? "";
    return firstLine === "" ? "error" : `error: ${firstLine}`;
  }
  if (content.trim() === "") {
    return "ok";
  }
  const lineCount = countLines(content);
  return lineCount === 1
    ? content
    : `${lineCount} lines, ${Buffer.byteLength(text, "utf8")} bytes`;
}

/** A "one-line" rendering: the call's header, with the result's outcome
 *  when a result is given. `collapsedRendering` is the view's own
 *  collapsed rendering: it shows more than a settled call's line when it
 *  adds the arg under a description or has call detail, and more than a
 *  pending call's line when it has any body text. */
export function renderOneLine(
  callHeader: ToolHeader,
  result: ToolResult | undefined,
  collapsedRendering: ToolLayoutRendering,
): ToolLayoutRendering {
  const collapsedBody = layoutBody(collapsedRendering);
  const collapsedHeader = layoutHeader(collapsedRendering) ?? {};
  return {
    level: "one-line",
    header:
      result === undefined
        ? callHeader
        : { ...callHeader, outcome: resultOutcome(result) },
    nextLevelShowsMore:
      result === undefined
        ? collapsedBody.some((block) => block.text.trim() !== "")
        : (collapsedHeader.description !== undefined &&
            collapsedHeader.arg !== undefined) ||
          collapsedBody.some((block) => block.part !== "result"),
  };
}

/** A layout rendering's header; none at coalesced. */
function layoutHeader(rendering: ToolLayoutRendering): ToolHeader | undefined {
  return rendering.level === "coalesced" ? undefined : rendering.header;
}

/** A layout rendering's body blocks: none at coalesced and one-line. */
export function layoutBody(
  rendering: ToolLayoutRendering,
): readonly ToolBlock[] {
  switch (rendering.level) {
    case "coalesced":
    case "one-line":
      return [];
    case "collapsed":
    case "expanded":
      return rendering.body;
  }
}

/** `rendering` with its header replaced (no header at coalesced). */
export function withHeader(
  rendering: ToolLayoutRendering,
  header: ToolHeader,
): ToolLayoutRendering {
  return rendering.level === "coalesced" ? rendering : { ...rendering, header };
}

/** `rendering` with its header's outcome replaced (no header at
 *  coalesced). */
export function withOutcome(
  rendering: ToolLayoutRendering,
  outcome: string,
): ToolLayoutRendering {
  return rendering.level === "coalesced"
    ? rendering
    : { ...rendering, header: { ...rendering.header, outcome } };
}

/** A "coalesced" rendering: a clause of amount 1, pending without a
 *  result; on an error result the view declines with
 *  `collapsedRendering`. */
export function renderCoalesced(
  context: ToolViewContext,
  result: ToolResult | undefined,
  collapsedRendering: ToolLayoutRendering,
  phrases: ToolPhrases,
): ToolLayoutRendering {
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
