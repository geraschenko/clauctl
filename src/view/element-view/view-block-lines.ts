/** View renderings as plain-text lines (`format`, the tree bodies): no
 *  wrapping and no generated ANSI. */

import { truncateText } from "../../core/generated/text.ts";
import type { ViewBlock } from "./view-rendering.ts";
import { TOOL_RESULT_GLYPH } from "../style/index.ts";

/** Columns `blockLines` puts before a nested block's text. */
export const NESTED_BLOCK_INDENT = 2;

/** A block nested under a header: a result block's first line after `⤷ `,
 *  its later lines and a plain block's lines indented two spaces.
 *  `maxChars` defined → each line cut to it. */
export function blockLines(
  block: ViewBlock,
  maxChars: number | undefined,
): string[] {
  const lines = block.text
    .split("\n")
    .map((line) =>
      maxChars === undefined ? line : truncateText(line, maxChars),
    );
  return lines.map((line, index) =>
    block.kind === "result" && index === 0
      ? `${TOOL_RESULT_GLYPH} ${line}`
      : line === ""
        ? ""
        : `  ${line}`,
  );
}

/** A text rendering's `header` and `body` as message-body lines: the
 *  header, then the body blocks. Conversation text stands verbatim at top
 *  level; any other block nests as under a tool header (blockLines). */
export function renderingLines(
  header: string | undefined,
  body: readonly ViewBlock[],
): string[] {
  return [
    ...(header === undefined ? [] : [header]),
    ...body.flatMap((block) =>
      block.isConversation === true
        ? [block.text]
        : blockLines(block, undefined),
    ),
  ];
}
