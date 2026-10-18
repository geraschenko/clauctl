/** The block view of text: assistant text, thinking, a user's words. */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { thinkingPhrase } from "./thinking-phrase.ts";
import type {
  CoalescedClause,
  TextRendering,
  TextViewContext,
} from "./view-rendering.ts";

/** Source lines shown at "collapsed": enough to recognize a message when
 *  scanning a conversation at a reduced level. */
export const COLLAPSED_TEXT_LINES = 5;

/** one-line: oneLinePrefix(text, maxChars); collapsed: the first
 *  COLLAPSED_TEXT_LINES source lines; expanded: all of it. coalesced:
 *  thinking gives its clause (amount thinkingSeconds) over the one-line
 *  header; markdown and plain decline with their one-line rendering. */
export interface TextView {
  render(
    text: string,
    level: ShownLevel,
    context: TextViewContext,
  ): TextRendering;
}

export const markdownTextView: TextView = textView("markdown");
export const thinkingView: TextView = textView("thinking");
export const plainTextView: TextView = textView("plain");

/** The view of text whose body blocks are of `kind`. */
function textView(kind: "markdown" | "thinking" | "plain"): TextView {
  return {
    render(
      text: string,
      level: ShownLevel,
      context: TextViewContext,
    ): TextRendering {
      const hasText = text.trim() !== "";
      if (level === "one-line" || level === "coalesced") {
        const coalescedClause: CoalescedClause | undefined =
          level === "coalesced" && kind === "thinking"
            ? {
                kind: { kind: "thinking" },
                amount: context.thinkingSeconds,
                phrase: thinkingPhrase,
              }
            : undefined;
        return {
          header: oneLinePrefix(text, context.maxChars),
          body: [],
          ...(coalescedClause === undefined ? {} : { coalescedClause }),
          nextLevelShowsMore: hasText,
        };
      }
      if (!hasText) {
        return { header: undefined, body: [], nextLevelShowsMore: false };
      }
      const lines = text.split("\n");
      const shown =
        level === "collapsed" && lines.length > COLLAPSED_TEXT_LINES
          ? lines.slice(0, COLLAPSED_TEXT_LINES).join("\n")
          : text;
      return {
        header: undefined,
        body: [{ text: shown, kind, isConversation: true }],
        nextLevelShowsMore: shown !== text,
      };
    },
  };
}
