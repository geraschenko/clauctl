/** The view of text: assistant text, thinking, a user's words. */

import {
  blockTextLines,
  markdownLines,
  oneLineClip,
  THINKING_TEXT_STYLE,
  withExpandHint,
} from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { thinkingPhrase } from "./thinking-phrase.ts";
import type {
  PresentationContext,
  TextViewContext,
  ElementRendering,
} from "./element-rendering.ts";

/** Source lines shown at "collapsed": enough to recognize a message when
 *  scanning a conversation at a reduced level. */
export const COLLAPSED_TEXT_LINES = 5;

/** one-line: the text on one line, cut to the width; collapsed: the first
 *  COLLAPSED_TEXT_LINES source lines; expanded: all of it (both as
 *  `conversationLines`, empty for blank text). coalesced: thinking gives
 *  its clause (amount thinkingSeconds); markdown and plain decline with
 *  their one-line rendering. */
export interface TextView {
  render(
    text: string,
    level: ShownLevel,
    context: TextViewContext,
  ): ElementRendering;
}

/** How a text's lines are drawn: markdown, thinking's grey italic
 *  markdown, or as typed. */
export type TextKind = "markdown" | "thinking" | "plain";

export const markdownTextView: TextView = textView("markdown");
export const thinkingView: TextView = textView("thinking");
export const plainTextView: TextView = textView("plain");

function textView(kind: TextKind): TextView {
  return {
    render(
      text: string,
      level: ShownLevel,
      context: TextViewContext,
    ): ElementRendering {
      const hasText = text.trim() !== "";
      if (level === "coalesced" && kind === "thinking") {
        return {
          level,
          coalescedClause: {
            kind: { kind: "thinking" },
            pending: false,
            amount: context.thinkingSeconds,
            phrase: thinkingPhrase,
          },
        };
      }
      const width = Math.max(1, context.width);
      if (level === "one-line" || level === "coalesced") {
        const line = oneLineClip(text, width);
        return {
          level: "one-line",
          lines: [
            hasText
              ? (withExpandHint([line], context.expandHint, width, true)[0] ??
                line)
              : line,
          ],
        };
      }
      if (!hasText) {
        return { level, lines: [] };
      }
      const shown = collapsedText(text, level);
      return {
        level,
        lines:
          shown === text
            ? conversationLines(text, kind, context)
            : withExpandHint(
                conversationLines(shown, kind, context),
                context.expandHint,
                width,
                false,
              ),
      };
    },
  };
}

/** The text a level shows: its first COLLAPSED_TEXT_LINES source lines at
 *  collapsed, all of it at expanded. */
export function collapsedText(
  text: string,
  level: "collapsed" | "expanded",
): string {
  const lines = text.split("\n");
  return level === "collapsed" && lines.length > COLLAPSED_TEXT_LINES
    ? lines.slice(0, COLLAPSED_TEXT_LINES).join("\n")
    : text;
}

/** A user's or the assistant's words in the context's width, never cut:
 *  markdown rendered under the context's theme (thinking in pi's grey
 *  italic), else wrapped as typed. */
export function conversationLines(
  text: string,
  kind: TextKind,
  context: PresentationContext,
): string[] {
  const width = Math.max(1, context.width);
  if (kind === "plain" || context.markdownTheme === undefined) {
    return [...blockTextLines(text, width, "wrap").lines];
  }
  return markdownLines(
    text,
    width,
    context.markdownTheme,
    kind === "thinking" ? { defaultTextStyle: THINKING_TEXT_STYLE } : {},
  ).map((line) => line.replace(/ +$/u, ""));
}
