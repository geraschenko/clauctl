/** Markdown rendering for every presentation: the only importer of
 *  pi-tui's `Markdown` (the `markdown-renderer` rule in
 *  .dependency-cruiser.cjs), and the transcript's markdown theme. */

import {
  type DefaultTextStyle,
  Markdown,
  type MarkdownTheme,
} from "@earendil-works/pi-tui";

/** pi's dark palette (pi coding-agent's dark.json) for markdown. */
const MARKDOWN_COLORS = {
  heading: "#f0c674",
  link: "#81a2be",
  linkUrl: "#666666",
  code: "#8abeb7",
  codeBlock: "#b5bd68",
  codeBlockBorder: "#808080",
  quote: "#808080",
  quoteBorder: "#808080",
  hr: "#808080",
  listBullet: "#8abeb7",
} as const;

/** Thinking's grey (pi's `thinkingText`). */
const THINKING_TEXT_COLOR = "#808080";

function truecolor(hex: string): (text: string) => string {
  const [r, g, b] = [1, 3, 5].map((start) =>
    parseInt(hex.slice(start, start + 2), 16),
  );
  return (text) => `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
}

export const MARKDOWN_THEME: MarkdownTheme = {
  heading: truecolor(MARKDOWN_COLORS.heading),
  link: truecolor(MARKDOWN_COLORS.link),
  linkUrl: truecolor(MARKDOWN_COLORS.linkUrl),
  code: truecolor(MARKDOWN_COLORS.code),
  codeBlock: truecolor(MARKDOWN_COLORS.codeBlock),
  codeBlockBorder: truecolor(MARKDOWN_COLORS.codeBlockBorder),
  quote: truecolor(MARKDOWN_COLORS.quote),
  quoteBorder: truecolor(MARKDOWN_COLORS.quoteBorder),
  hr: truecolor(MARKDOWN_COLORS.hr),
  listBullet: truecolor(MARKDOWN_COLORS.listBullet),
  // claude indents code-block content at the block indent, not deeper
  // (parity spec; the kept fences are a recorded divergence).
  codeBlockIndent: "",
  bold: (text) => `\x1b[1m${text}\x1b[22m`,
  italic: (text) => `\x1b[3m${text}\x1b[23m`,
  underline: (text) => `\x1b[4m${text}\x1b[24m`,
  strikethrough: (text) => `\x1b[9m${text}\x1b[29m`,
};

/** Thinking's text style: pi's grey italic. */
export const THINKING_TEXT_STYLE: DefaultTextStyle = {
  color: truecolor(THINKING_TEXT_COLOR),
  italic: true,
};

export interface MarkdownOptions {
  /** The text's style outside markdown spans (thinking's grey italic). */
  readonly defaultTextStyle?: DefaultTextStyle;
  /** Columns of padding on each side, inside `width`. */
  readonly paddingX?: number;
}

/** `text` rendered as markdown in `width` columns, each line padded to
 *  the width with spaces (pi's `Markdown`). */
export function markdownLines(
  text: string,
  width: number,
  theme: MarkdownTheme,
  options: MarkdownOptions = {},
): readonly string[] {
  return new Markdown(
    text,
    options.paddingX ?? 0,
    0,
    theme,
    options.defaultTextStyle,
  ).render(Math.max(1, width));
}
