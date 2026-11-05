import { oneLinePrefix } from "../../core/generated/text.ts";
import type { HookOutputElement } from "../element/index.ts";
import { PLAIN_STYLE, type Style } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { hookOutputBlock, hookOutputText } from "./hook-output-block.ts";
import type { TextRendering } from "./view-rendering.ts";

/** The lines a collapsed hook output shows before `… +N lines`. */
const COLLAPSED_LINE_COUNT = 5;

/** Coalesced: a clause (`2×PostToolUse context`); one-line: the output's
 *  text cut to one line under its label (`PostToolUse:Bash: …`, `Stop
 *  error (exit 1): …`); collapsed: its block's first
 *  COLLAPSED_LINE_COUNT lines; expanded: its block; allow feedback as
 *  typed and never cut, stderr lines (and a blocking error) in `style.error`. */
export function renderHookOutput(
  element: HookOutputElement,
  level: ShownLevel,
  style: Style,
  maxChars: number,
): TextRendering {
  const { hookOutput } = element;
  switch (level) {
    case "coalesced": {
      const clauseName = `${hookOutput.hookEvent} ${hookOutput.detail.kind}`;
      return {
        level,
        coalescedClause: {
          kind: {
            kind: "hook",
            event: hookOutput.hookEvent,
            output: hookOutput.detail.kind,
          },
          pending: false,
          amount: 1,
          phrase: (count) =>
            count === undefined || count === 1
              ? clauseName
              : `${count}×${clauseName}`,
        },
      };
    }
    case "one-line": {
      const text = hookOutputText(hookOutput, PLAIN_STYLE);
      return {
        level,
        header: oneLinePrefix(text, maxChars),
        nextLevelShowsMore: text.includes("\n"),
      };
    }
    case "collapsed": {
      const block = hookOutputBlock(hookOutput, style);
      const lines = block.text.split("\n");
      const cutLineCount =
        block.isConversation === true
          ? 0
          : Math.max(0, lines.length - COLLAPSED_LINE_COUNT);
      return {
        level,
        header: undefined,
        body: [
          cutLineCount === 0
            ? block
            : {
                ...block,
                text: [
                  ...lines.slice(0, COLLAPSED_LINE_COUNT),
                  style.dim(`… +${cutLineCount} lines`),
                ].join("\n"),
              },
        ],
        nextLevelShowsMore: cutLineCount > 0,
      };
    }
    case "expanded":
      return {
        level,
        header: undefined,
        body: [hookOutputBlock(hookOutput, style)],
      };
  }
}
