/** The block view of text: assistant text, thinking, a user's words. */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { Style } from "../style.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type {
  CoalescedClause,
  TextRendering,
  TextViewContext,
} from "./view-rendering.ts";

/** Source lines shown at "collapsed": enough to recognize a message when
 *  scanning a conversation at a reduced level. */
export const COLLAPSED_TEXT_LINES = 5;

/** Whole seconds for a "Thought for Ns" phrase, as claude 2.1.258 shows
 *  them: floored, with a 1s minimum for sub-second durations (observed in
 *  parity captures; all multi-second durations matched the floor). */
export function displayThinkingSeconds(seconds: number): number {
  return Math.max(1, Math.floor(seconds));
}

function thinkingPhrase(seconds: number | undefined, style: Style): string {
  return seconds === undefined
    ? "Thought"
    : `Thought for ${style.bold(`${displayThinkingSeconds(seconds)}s`)}`;
}

/** A thinking rendering's header as a labelled summary part:
 *  "[thinking] hmm", or "[thinking]" when there is no header text. */
export function thinkingSummary(header: string | undefined): string {
  return header === undefined || header === ""
    ? "[thinking]"
    : `[thinking] ${header}`;
}

/** one-line: oneLinePrefix(text, maxChars); collapsed: the first
 *  COLLAPSED_TEXT_LINES source lines; expanded: all of it. coalesced:
 *  thinking gives its clause (amount thinkingSeconds) over the one-line
 *  header; markdown and plain decline with their one-line rendering. */
export function textRendering(
  text: string,
  kind: "markdown" | "thinking" | "plain",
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
}
