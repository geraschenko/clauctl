/** A thinking element's view: a summary line with its message's thinking
 *  tokens and its duration, then its text (or that the API redacted it). */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { ThinkingElement } from "../element/index.ts";
import { clipToWidth, type Style, withExpandHint } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { collapsedText, conversationLines } from "./text-view.ts";
import {
  type PresentationContext,
  singleLineRendering,
  type ElementRendering,
} from "./element-rendering.ts";

/** Collapsed and expanded: `Thought for N tokens (Ns)` over the text (the
 *  first COLLAPSED_TEXT_LINES lines at collapsed); the seconds floored and
 *  omitted at 0, since a message's later entries follow its first at
 *  once. One-line: `(Thought for N tokens) text` on one line. Redacted
 *  (empty) text: the summary line and `(text redacted)` on one line.
 *  Coalesced: a clause whose amount is the message's thinking tokens,
 *  counted once per message (`amountKey`: each of a message's entries
 *  carries its full usage, tests/sdk/api-message-facts.test.ts). */
export function renderThinking(
  element: ThinkingElement,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  const { style } = context;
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
  const width = Math.max(1, context.width);
  const wholeSeconds =
    element.thinkingSeconds === undefined
      ? 0
      : Math.floor(element.thinkingSeconds);
  const boldTokens =
    tokens === undefined ? undefined : style.bold(String(tokens));
  const summary = [
    `Thought${boldTokens === undefined ? "" : ` for ${boldTokens} tokens`}`,
    ...(wholeSeconds === 0 ? [] : [`(${wholeSeconds}s)`]),
  ].join(" ");
  if (element.text === "") {
    return singleLineRendering(
      clipToWidth(`${summary} (text redacted)`, width),
      level,
    );
  }
  if (level === "one-line") {
    const oneLineSummary =
      boldTokens !== undefined
        ? `Thought for ${boldTokens} tokens`
        : wholeSeconds !== 0
          ? `Thought for ${wholeSeconds}s`
          : "Thought";
    const line = clipToWidth(
      `(${oneLineSummary}) ${oneLinePrefix(element.text, width + 1)}`,
      width,
    );
    return {
      level,
      lines: [
        withExpandHint([line], context.expandHint, width, true)[0] ?? line,
      ],
    };
  }
  const header = clipToWidth(summary, width);
  const shownText = collapsedText(element.text, level);
  const lines = [header, ...conversationLines(shownText, "thinking", context)];
  return {
    level,
    lines:
      shownText === element.text
        ? lines
        : withExpandHint(lines, context.expandHint, width, false),
  };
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
