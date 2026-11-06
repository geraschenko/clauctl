/** The rendering every attachment view returns, given its summary. */

import {
  blockTextLines,
  clipToWidth,
  withExpandHint,
} from "../../style/index.ts";
import type { ShownLevel } from "../expansion-level.ts";
import { collapsedOutputSummary } from "../tool-view/index.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "../element-rendering.ts";

/** Grey lines. First, `<type>: <summary>` (`<type>` when the summary is
 *  empty) cut to the width, at every level. Under it, collapsed: one line
 *  (collapsedOutputSummary of the joined wire texts); expanded: the wire
 *  texts, wrapped; nothing when the CLI renders the attachment to nothing
 *  (`wireTexts` undefined). Coalesced: a clause naming the type
 *  (`2×token_usage` for two). */
export function wireTextRendering(
  type: string,
  summary: string,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  if (level === "coalesced") {
    return {
      level,
      coalescedClause: {
        kind: { kind: "attachment", type },
        pending: false,
        amount: 1,
        phrase: (count) =>
          count === undefined || count === 1 ? type : `${count}×${type}`,
      },
    };
  }
  const { style } = context;
  const width = Math.max(1, context.width);
  const header = clipToWidth(
    summary === "" ? type : `${type}: ${summary}`,
    width,
  );
  const wireText = wireTexts?.join("\n") ?? "";
  const hint = (lines: readonly string[]): string[] =>
    withExpandHint(lines, context.expandHint, width, true);
  if (level === "one-line") {
    const line = style.grey(header);
    return {
      level,
      lines: [wireText === "" ? line : (hint([line])[0] ?? line)],
    };
  }
  if (wireText === "") {
    return { level, lines: [style.grey(header)] };
  }
  const shown =
    level === "collapsed" ? collapsedOutputSummary(wireText) : wireText;
  const lines = [
    header,
    ...blockTextLines(shown, width, level === "expanded" ? "wrap" : "truncate")
      .lines,
  ].map((line) => style.grey(line));
  return { level, lines: shown === wireText ? lines : hint(lines) };
}
