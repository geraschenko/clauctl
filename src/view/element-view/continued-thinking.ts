/** A message's thinking amounts show once, on its first shown thinking
 *  block: every sink folds `markContinuedThinking` over its shown elements
 *  in order (format per stream, the tree down the parent chain, the TUI
 *  at each rebuild). */

import type { Element } from "../element/index.ts";
import { showAtLevel } from "./show-at-level.ts";
import type { ShownElement } from "./shown-element.ts";

/** `element` as shown after the shown elements before it, the last shown
 *  thought block among them being `lastThoughtMessageId`'s: a thought
 *  block of that message becomes thought-continued. Returns the element
 *  and the last thought block's message id the next shown element sees. */
export function markContinuedThinking<E extends Element>(
  element: E,
  lastThoughtMessageId: string | undefined,
): { readonly element: E; readonly lastThoughtMessageId: string | undefined } {
  if (element.kind !== "thinking" || element.thinkingTime.kind !== "thought") {
    return { element, lastThoughtMessageId };
  }
  const messageId = element.apiMessageFacts.id;
  if (messageId === lastThoughtMessageId) {
    return {
      element: { ...element, thinkingTime: { kind: "thought-continued" } },
      lastThoughtMessageId,
    };
  }
  return { element, lastThoughtMessageId: messageId };
}

/** One unit's shown elements (a message's, an entry's) in a sink's order,
 *  and the last shown thought block's message id through them and the
 *  units before them: the next unit's `lastThoughtMessageId`. */
export interface ShownElementGroup {
  readonly shownElements: readonly ShownElement[];
  readonly lastThoughtMessageId: string | undefined;
}

/** `markContinuedThinking` over a unit's shown elements in order, after
 *  units whose last shown thought block is `lastThoughtMessageId`'s. */
export function markContinuedThinkingShown(
  shownElements: readonly ShownElement[],
  lastThoughtMessageId: string | undefined,
): ShownElementGroup {
  let lastThoughtMessageIdSoFar = lastThoughtMessageId;
  const markedShownElements = shownElements.map((shownElement) => {
    const marked = markContinuedThinking(
      shownElement.element,
      lastThoughtMessageIdSoFar,
    );
    lastThoughtMessageIdSoFar = marked.lastThoughtMessageId;
    return marked.element.kind === "thinking" &&
      marked.element !== shownElement.element
      ? showAtLevel(marked.element, shownElement.level)
      : shownElement;
  });
  return {
    shownElements: markedShownElements,
    lastThoughtMessageId: lastThoughtMessageIdSoFar,
  };
}
