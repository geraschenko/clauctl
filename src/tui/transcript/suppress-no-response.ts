import type { AssistantElement } from "../../view/element/index.ts";

/** The text the CLI synthesizes as an assistant message to close an
 *  interrupted turn; claude never shows it. Pinned by
 *  tests/sdk/synthetic-assistant.test.ts. */
export const NO_RESPONSE_REQUESTED = "No response requested.";

/** No elements for a message of assistant text alone reading
 *  NO_RESPONSE_REQUESTED; the elements otherwise. */
export function suppressNoResponse(
  elements: readonly AssistantElement[],
): readonly AssistantElement[] {
  const suppress =
    elements.length > 0 &&
    elements.every((element) => element.kind === "assistantText") &&
    elements
      .map((element) => (element.kind === "assistantText" ? element.text : ""))
      .join("")
      .trim() === NO_RESPONSE_REQUESTED;
  return suppress ? [] : elements;
}
