/** Dropping elements whose text is whitespace only, for sinks that show
 *  nothing for them. */

import type { Element } from "./element.ts";
import type { UserTurnPart } from "./user-turn-parts.ts";

/** The elements without whitespace-only text (assistant text, a prompt's
 *  or context tag's words, a compact summary): what a sink that shows
 *  nothing for blank text levels. Thinking is never dropped for its text:
 *  blank thinking is redacted thinking. */
export function withoutBlankText<SinkElement extends Element>(
  elements: readonly SinkElement[],
): SinkElement[] {
  return elements.filter((element) => !isBlankText(element));
}

function isBlankText(element: Element): boolean {
  switch (element.kind) {
    case "assistantText":
    case "compactSummary":
      return element.text.trim() === "";
    case "userTurnPart":
      return isBlankWords(element.part);
    case "thinking":
    case "tool":
    case "toolResult":
    case "hookOutput":
    case "attachment":
    case "interruptMarker":
    case "compactBoundary":
    case "control":
    case "notice":
    case "other":
      return false;
  }
}

/** A prompt or context tag of whitespace only; a command or its output
 *  always shows (an empty output as `(no output)`). */
function isBlankWords(part: UserTurnPart): boolean {
  switch (part.kind) {
    case "prompt":
    case "contextTag":
      return part.text.trim() === "";
    case "slashCommand":
    case "slashCommandOutput":
    case "bashInput":
    case "bashOutput":
      return false;
  }
}
