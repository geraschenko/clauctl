/** The view of a user turn's parts (`UserTurnPart`). */

import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { UserTurnPart } from "../element/index.ts";
import {
  blockTextLines,
  oneLineClip,
  type Style,
  withExpandHint,
} from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { commandLine, outputText } from "./part-text.ts";
import { collapsedText, conversationLines } from "./text-view.ts";
import { collapsedOutputSummary } from "./tool-view/index.ts";
import {
  type PresentationContext,
  singleLineRendering,
  type ElementRendering,
} from "./element-rendering.ts";

/** prompt, contextTag: the words as `TextView`s show them, with claude's
 *  prompt styling under a markdown theme (white, inline markdown styled).
 *  slashCommand, bashInput: the command line (`/name args`, `! cmd`) cut
 *  as a prompt's words are, white under a markdown theme, its markdown
 *  left literal. slashCommandOutput, bashOutput: the
 *  output's text, which its sink places as a result:
 *  collapsedOutputSummary at collapsed, the full output at expanded; an
 *  empty output is `(no output)`, dim, at every level. Declines coalesced
 *  with the one-line rendering. */
export interface UserTurnPartView {
  render(
    part: UserTurnPart,
    level: ShownLevel,
    context: PresentationContext,
  ): ElementRendering;
}

export const userTurnPartView: UserTurnPartView = { render };

const NO_OUTPUT = "(no output)";

function render(
  part: UserTurnPart,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  const width = Math.max(1, context.width);
  const shownLevel = level === "coalesced" ? "one-line" : level;
  if (part.kind === "prompt" || part.kind === "contextTag") {
    return renderWords(part.text, shownLevel, context);
  }
  const line = commandLine(part);
  if (line !== undefined) {
    return renderCommandLine(line, shownLevel, context);
  }
  const output = outputText(part) ?? "";
  if (output === "") {
    return singleLineRendering(
      context.style.dim(oneLineClip(NO_OUTPUT, width)),
      shownLevel,
    );
  }
  const summary = collapsedOutputSummary(output);
  if (shownLevel === "one-line") {
    const clipped = oneLineClip(summary, width);
    return {
      level: shownLevel,
      lines: [
        withExpandHint([clipped], context.expandHint, width, true)[0] ??
          clipped,
      ],
    };
  }
  const shown = shownLevel === "collapsed" ? summary : output;
  const lines = [
    ...blockTextLines(
      shown,
      width,
      shownLevel === "expanded" ? "wrap" : "truncate",
    ).lines,
  ];
  return {
    level: shownLevel,
    lines:
      shown === output
        ? lines
        : withExpandHint(lines, context.expandHint, width, true),
  };
}

/** A user's words: plainTextView's levels, drawn as `promptLines`. */
function renderWords(
  text: string,
  level: Exclude<ShownLevel, "coalesced">,
  context: PresentationContext,
): ElementRendering {
  const width = Math.max(1, context.width);
  if (level === "one-line") {
    return {
      level,
      lines: [
        promptLines(oneLineClip(text, promptWidth(context)), context)[0] ?? "",
      ],
    };
  }
  if (text.trim() === "") {
    return { level, lines: [] };
  }
  const shown = collapsedText(text, level);
  const lines = promptLines(shown, context);
  return {
    level,
    lines:
      shown === text
        ? lines
        : withExpandHint(lines, context.expandHint, width, false),
  };
}

/** A command line: at one-line clipped, above it `collapsedText`'s cut
 *  wrapped; white under a markdown theme. */
function renderCommandLine(
  line: string,
  level: Exclude<ShownLevel, "coalesced">,
  context: PresentationContext,
): ElementRendering {
  const width = Math.max(1, context.width);
  const white = (text: string): string =>
    context.markdownTheme === undefined ? text : context.style.white(text);
  if (level === "one-line") {
    return { level, lines: [white(oneLineClip(line, width))] };
  }
  const shown = collapsedText(line, level);
  const lines = wrapTextWithAnsi(shown, width).map(white);
  return {
    level,
    lines:
      shown === line
        ? lines
        : withExpandHint(lines, context.expandHint, width, false),
  };
}

/** Under a markdown theme claude's prompt echo: white, inline markdown
 *  styled with its markers consumed (so wrap points match the styled
 *  text), wrapped ANSI-aware at `promptWidth`. Otherwise the words as
 *  typed. */
function promptLines(text: string, context: PresentationContext): string[] {
  if (context.markdownTheme === undefined) {
    return conversationLines(text, "plain", context);
  }
  const { style } = context;
  return wrapTextWithAnsi(
    style.white(styleInlineMarkdown(text, style)),
    promptWidth(context),
  );
}

/** The prompt's columns: under a markdown theme one short of the width
 *  (claude leaves the band's last column empty: 2.1.280 captures). */
function promptWidth(context: PresentationContext): number {
  return Math.max(
    1,
    context.markdownTheme === undefined ? context.width : context.width - 1,
  );
}

/** Styles the inline markdown claude renders in the prompt echo, consuming
 *  the markers: `` `code` ``, **bold**, *italic*. Code spans are styled
 *  first so markers inside them stay literal; block markdown (headings,
 *  lists, fences) is untouched. */
function styleInlineMarkdown(text: string, style: Style): string {
  return text
    .split(/(`[^`\n]+`)/)
    .map((segment, index) =>
      index % 2 === 1
        ? style.promptCode(segment.slice(1, -1))
        : segment
            .replace(/\*\*([^*\n]+)\*\*/g, (_, inner: string) =>
              style.bold(inner),
            )
            .replace(/\*([^*\n]+)\*/g, (_, inner: string) =>
              style.italic(inner),
            ),
    )
    .join("");
}
