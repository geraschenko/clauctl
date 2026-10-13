/** A tool call or result as `format` text: its one-line header, then its
 *  view's body blocks — a result block's first line after `⤷ `, its later
 *  lines and a plain block's lines indented two spaces. No wrapping (width
 *  is the reader's concern) and no generated ANSI; collapsed, lines are cut
 *  to `maxChars` except a conversation block's. */

import type { ToolCall } from "../core/session/track-tool-calls.ts";
import { truncateText } from "../core/generated/text.ts";
import {
  type ExpansionLevel,
  oneLineHeader,
  type ToolBlock,
  type ToolViewContext,
  toolViewFor,
} from "./entry-view/index.ts";
import { TOOL_RESULT_GLYPH } from "./glyphs.ts";
import type { RenderToolResult } from "./render-types.ts";
import { PLAIN_STYLE } from "./style.ts";

/** `format`'s input is SDK messages (`get-messages` output, `tail` events),
 *  whose shape has no cwd field, unlike session entries; so `format` paths
 *  are not cwd-relative (only `~`-abbreviated). */
const FORMAT_CONTEXT: ToolViewContext = { cwd: undefined, style: PLAIN_STYLE };

/** The header line, then the body lines (none at "one-line"); `result`
 *  absent → the pending call. `maxChars` bounds the header line below "expanded". */
export function toolTextLines(
  call: ToolCall,
  level: ExpansionLevel,
  maxChars: number,
  result?: RenderToolResult,
): string[] {
  const { header, body } = toolViewFor(call.name).render(
    call.input,
    level,
    FORMAT_CONTEXT,
    result,
  );
  return [
    oneLineHeader(
      call.name,
      header,
      result?.isError === true,
      // Args JSON is omitted when the header shows every arg, so the
      // expanded header must not clip them.
      level === "expanded" ? Infinity : maxChars,
    ),
    ...body.flatMap((block) =>
      blockLines(
        block,
        level === "collapsed" && block.isConversation !== true
          ? maxChars
          : undefined,
      ),
    ),
  ];
}

/** `maxChars` defined → each line cut to it. */
function blockLines(block: ToolBlock, maxChars: number | undefined): string[] {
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
