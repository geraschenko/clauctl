/** A thinking element's view: a summary line with its message's thinking
 *  tokens and its duration (on the message's first shown block only),
 *  then its text (or that the API redacted it). */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { ThinkingElement } from "../element/index.ts";
import { clipToWidth, type Style, withExpandHint } from "../style/index.ts";
import type { LinesLevel } from "./expansion-level.ts";
import { collapsedText, conversationLines } from "./text-view.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { PresentationContext } from "./presentation-context.ts";

/** A clause whose amount is its message's thinking tokens (none on a
 *  continued block, `markContinuedThinking`); pending, without an amount,
 *  while the thinking is still going. */
export function thinkingClause(element: ThinkingElement): CoalescedClause {
  switch (element.thinkingTime.kind) {
    case "still-thinking":
      return {
        kind: { kind: "thinking" },
        pending: true,
        amount: undefined,
        phrase: () => "thinking",
      };
    case "thought":
    case "thought-continued":
      return {
        kind: { kind: "thinking" },
        pending: false,
        amount: thinkingTokens(element),
        phrase: thinkingTokensPhrase,
      };
  }
}

/** Collapsed and expanded: `Thought for N tokens (Ns)` over the text (the
 *  first COLLAPSED_TEXT_LINES lines at collapsed); the seconds floored and
 *  omitted at 0, since a message's later entries follow its first at
 *  once. One-line: `(Thought for N tokens) text` on one line. Redacted
 *  (empty or whitespace) text: the summary line alone. */
export function thinkingLines(
  element: ThinkingElement,
  level: LinesLevel,
  context: PresentationContext,
): readonly string[] {
  const { style } = context;
  const tokens = thinkingTokens(element);
  const width = Math.max(1, context.width);
  const { thinkingTime } = element;
  // A thinking block's text ends in blank lines (every one in the
  // session files looked at ends "\n\n"); drawn, they would add to the
  // blank line its spaced block already keeps below it.
  const text = element.text.trimEnd();
  switch (thinkingTime.kind) {
    case "still-thinking":
      return stillThinkingLines(text, level, context);
    case "thought-continued":
      return continuedThinkingLines(text, level, context);
    case "thought":
      break;
  }
  const { seconds } = thinkingTime;
  const wholeSeconds = seconds === undefined ? 0 : Math.floor(seconds);
  const boldTokens =
    tokens === undefined ? undefined : style.bold(String(tokens));
  const summary = [
    `Thought${boldTokens === undefined ? "" : ` for ${boldTokens} tokens`}`,
    ...(wholeSeconds === 0 ? [] : [`(${wholeSeconds}s)`]),
  ].join(" ");
  if (text === "") {
    return [clipToWidth(summary, width)];
  }
  if (level === "one-line") {
    const oneLineSummary =
      boldTokens !== undefined
        ? `Thought for ${boldTokens} tokens`
        : wholeSeconds !== 0
          ? `Thought for ${wholeSeconds}s`
          : "Thought";
    const line = clipToWidth(
      `(${oneLineSummary}) ${oneLinePrefix(text, width + 1)}`,
      width,
    );
    return [withExpandHint([line], context.expandHint, width, true)[0] ?? line];
  }
  const header = clipToWidth(summary, width);
  const shownText = collapsedText(text, level);
  const lines = [header, ...conversationLines(shownText, "thinking", context)];
  return shownText === text
    ? lines
    : withExpandHint(lines, context.expandHint, width, false);
}

/** A stream's thinking: `Thinking…` over its text so far, without a
 *  count; `(Thinking…) text` at one-line. */
function stillThinkingLines(
  text: string,
  level: LinesLevel,
  context: PresentationContext,
): readonly string[] {
  const width = Math.max(1, context.width);
  // Without text so far (before its first delta, or whitespace only):
  // the header alone.
  const hasText = text.trim() !== "";
  switch (level) {
    case "one-line":
      return [
        clipToWidth(
          hasText
            ? `(Thinking…) ${oneLinePrefix(text, width + 1)}`
            : "(Thinking…)",
          width,
        ),
      ];
    case "collapsed":
    case "expanded":
      return [
        clipToWidth("Thinking…", width),
        ...(hasText
          ? conversationLines(collapsedText(text, level), "thinking", context)
          : []),
      ];
  }
}

/** A block whose message's amounts show on an earlier block: its text
 *  alone, without a summary line; `(Thought) text` at one-line, so the
 *  line still reads as thinking. Redacted text: `Thought` at every
 *  level, so the block still shows. */
function continuedThinkingLines(
  text: string,
  level: LinesLevel,
  context: PresentationContext,
): readonly string[] {
  const width = Math.max(1, context.width);
  if (text.trim() === "") {
    return [clipToWidth("Thought", width)];
  }
  if (level === "one-line") {
    const line = clipToWidth(
      `(Thought) ${oneLinePrefix(text, width + 1)}`,
      width,
    );
    return [withExpandHint([line], context.expandHint, width, true)[0] ?? line];
  }
  const shownText = collapsedText(text, level);
  const lines = conversationLines(shownText, "thinking", context);
  return shownText === text
    ? lines
    : withExpandHint(lines, context.expandHint, width, false);
}

/** The message's thinking token count on a thought block; undefined on
 *  any other block and where the input has none (live frames, interrupted
 *  messages: tests/sdk/api-message-facts.test.ts). */
function thinkingTokens(element: ThinkingElement): number | undefined {
  return element.thinkingTime.kind === "thought"
    ? element.apiMessageFacts.usage.output_tokens_details?.thinking_tokens
    : undefined;
}

/** "thought", or "thought for N tokens" with N bold; lower case like
 *  every clause (the run line capitalizes its first letter). */
function thinkingTokensPhrase(
  tokens: number | undefined,
  style: Style,
): string {
  return tokens === undefined || tokens === 0
    ? "thought"
    : `thought for ${style.bold(String(tokens))} tokens`;
}
