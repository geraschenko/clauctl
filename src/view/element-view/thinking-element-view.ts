/** A thinking element's view: its message's thinking tokens and duration
 *  in the header, its text (or that the API redacted it) in the body. */

import type { ThinkingElement } from "../element/index.ts";
import type { Style } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { COLLAPSED_TEXT_LINES } from "./text-view.ts";
import type { TextRendering, ViewBlock } from "./view-rendering.ts";

const TEXT_REDACTED = "(text redacted)";

/** One-line and above: `Thought for N tokens (Ns)` over the text (the
 *  first COLLAPSED_TEXT_LINES lines at collapsed); the seconds floored and
 *  omitted at 0, since a message's later entries follow its first at
 *  once. Coalesced: a clause
 *  whose amount is the message's thinking tokens, counted once per
 *  message (`amountKey`: each of a message's entries carries its full
 *  usage, tests/sdk/api-message-facts.test.ts). */
export function renderThinking(
  element: ThinkingElement,
  level: ShownLevel,
  style: Style,
): TextRendering {
  const tokens = thinkingTokens(element);
  if (level === "coalesced") {
    return {
      level,
      coalescedClause: {
        kind: { kind: "thinking" },
        pending: false,
        amount: tokens ?? 0,
        amountKey: element.apiMessageFacts.id,
        phrase: thinkingTokensPhrase,
      },
    };
  }
  const wholeSeconds =
    element.thinkingSeconds === undefined
      ? 0
      : Math.floor(element.thinkingSeconds);
  const header = [
    `Thought${tokens === undefined ? "" : ` for ${style.bold(String(tokens))} tokens`}`,
    ...(wholeSeconds === 0 ? [] : [`(${wholeSeconds}s)`]),
  ].join(" ");
  if (level === "one-line") {
    return { level, header, nextLevelShowsMore: true };
  }
  const text = element.text === "" ? TEXT_REDACTED : element.text;
  const lines = text.split("\n");
  const shownText =
    level === "collapsed" && lines.length > COLLAPSED_TEXT_LINES
      ? lines.slice(0, COLLAPSED_TEXT_LINES).join("\n")
      : text;
  const body: ViewBlock[] = [
    { text: shownText, kind: "thinking", isConversation: true },
  ];
  return level === "expanded"
    ? { level, header, body }
    : { level, header, body, nextLevelShowsMore: shownText !== text };
}

/** The message's thinking token count; undefined where the input has
 *  none (live frames, interrupted messages:
 *  tests/sdk/api-message-facts.test.ts). */
function thinkingTokens(element: ThinkingElement): number | undefined {
  return element.apiMessageFacts.usage.output_tokens_details?.thinking_tokens;
}

/** "Thought", or "Thought for N tokens" with N bold. */
function thinkingTokensPhrase(
  tokens: number | undefined,
  style: Style,
): string {
  return tokens === undefined || tokens === 0
    ? "Thought"
    : `Thought for ${style.bold(String(tokens))} tokens`;
}
