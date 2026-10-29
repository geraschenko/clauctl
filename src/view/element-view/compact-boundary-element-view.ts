import { oneLinePrefix } from "../../core/generated/text.ts";
import type { CompactBoundaryElement } from "../element/index.ts";
import { formatTokens } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type { TextRendering } from "./view-rendering.ts";

/** `context compacted (a → b tokens, auto)`, each part where known, as
 *  the header at every level; coalesced declines to one-line. */
export function renderCompactBoundary(
  element: CompactBoundaryElement,
  level: ShownLevel,
  maxChars: number,
): TextRendering {
  const header = oneLinePrefix(compactBoundaryText(element), maxChars);
  switch (level) {
    case "coalesced":
    case "one-line":
      return { level: "one-line", header, nextLevelShowsMore: false };
    case "collapsed":
      return { level, header, body: [], nextLevelShowsMore: false };
    case "expanded":
      return { level, header, body: [] };
  }
}

function compactBoundaryText({
  trigger,
  preTokens,
  postTokens,
}: CompactBoundaryElement): string {
  const tokenSummary =
    typeof preTokens !== "number"
      ? undefined
      : typeof postTokens === "number"
        ? `${formatTokens(preTokens)} → ${formatTokens(postTokens)} tokens`
        : `${formatTokens(preTokens)} tokens`;
  const parts = [tokenSummary, trigger].filter((part) => part !== undefined);
  return parts.length === 0
    ? "context compacted"
    : `context compacted (${parts.join(", ")})`;
}
