import type { CompactBoundaryElement } from "../element/index.ts";
import { formatTokens, oneLineClip } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import {
  type PresentationContext,
  singleLineRendering,
  type ElementRendering,
} from "./element-rendering.ts";

/** `context compacted (a → b tokens, auto)`, each part where known, as
 *  one line at every level; coalesced declines to one-line. */
export function renderCompactBoundary(
  element: CompactBoundaryElement,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  const line = oneLineClip(compactBoundaryText(element), context.width);
  return singleLineRendering(line, level);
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
