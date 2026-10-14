/** View renderings as `format` text: no wrapping and no generated ANSI. */

import { truncateText } from "../core/generated/text.ts";
import type { TextRendering, ViewBlock } from "../view/entry-view/index.ts";
import { TOOL_RESULT_GLYPH } from "../view/glyphs.ts";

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

/** A rendering as message-body lines: its header, then its body blocks.
 *  Conversation text stands verbatim at top level; any other block nests
 *  as under a tool header (blockLines). */
export function renderingLines(rendering: TextRendering): string[] {
  return [
    ...(rendering.header === undefined ? [] : [rendering.header]),
    ...rendering.body.flatMap((block) =>
      block.isConversation === true
        ? [block.text]
        : blockLines(block, undefined),
    ),
  ];
}
