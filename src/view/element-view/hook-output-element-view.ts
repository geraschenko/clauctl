import type { HookOutputElement } from "../element/index.ts";
import {
  oneLineClip,
  PLAIN_STYLE,
  type Style,
  withExpandHint,
} from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import {
  hookOutputLines,
  hookOutputText,
  isAllowFeedback,
} from "./hook-output-block.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "./element-rendering.ts";

/** The lines a collapsed hook output shows before `… +N lines`. */
const COLLAPSED_LINE_COUNT = 5;

/** Grey lines. Coalesced: a clause (`2×PostToolUse context`); one-line: the output's
 *  text cut to one line under its label (`PostToolUse:Bash: …`, `Stop
 *  error (exit 1): …`); collapsed: its lines' first
 *  COLLAPSED_LINE_COUNT; expanded: its lines (hookOutputLines); allow feedback as
 *  typed and never cut, stderr lines (and a blocking error) in `style.error`. */
export function renderHookOutput(
  element: HookOutputElement,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  const { hookOutput } = element;
  const { style } = context;
  const width = Math.max(1, context.width);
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
      const line = style.grey(oneLineClip(text, width));
      return {
        level,
        lines: [
          text.includes("\n")
            ? (withExpandHint([line], context.expandHint, width, true)[0] ??
              line)
            : line,
        ],
      };
    }
    case "collapsed": {
      const lines = greyLines(hookOutputLines(hookOutput, style, width), style);
      const cutLineCount = isAllowFeedback(hookOutput)
        ? 0
        : Math.max(0, lines.length - COLLAPSED_LINE_COUNT);
      return {
        level,
        lines:
          cutLineCount === 0
            ? lines
            : withExpandHint(
                [
                  ...lines.slice(0, COLLAPSED_LINE_COUNT),
                  style.grey(style.dim(`… +${cutLineCount} lines`)),
                ],
                context.expandHint,
                width,
                true,
              ),
      };
    }
    case "expanded":
      return {
        level,
        lines: greyLines(hookOutputLines(hookOutput, style, width), style),
      };
  }
}

function greyLines(lines: readonly string[], style: Style): string[] {
  return lines.map((line) => style.grey(line));
}
