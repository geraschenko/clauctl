import type { CompactBoundaryElement } from "../element/index.ts";
import { formatTokens, oneLineClip } from "../style/index.ts";
import type { PresentationContext } from "./presentation-context.ts";

/** `context compacted (a → b tokens, auto)`, each part where known, as
 *  one dim line at every level. */
export function compactBoundaryLines(
  element: CompactBoundaryElement,
  context: PresentationContext,
): readonly string[] {
  return [
    context.style.dim(oneLineClip(compactBoundaryText(element), context.width)),
  ];
}

function compactBoundaryText({
  trigger,
  preTokens,
  postTokens,
}: CompactBoundaryElement): string {
  const tokenSummary =
    preTokens === undefined
      ? undefined
      : postTokens !== undefined
        ? `${formatTokens(preTokens)} → ${formatTokens(postTokens)} tokens`
        : `${formatTokens(preTokens)} tokens`;
  const parts = [tokenSummary, trigger].filter((part) => part !== undefined);
  return parts.length === 0
    ? "context compacted"
    : `context compacted (${parts.join(", ")})`;
}
