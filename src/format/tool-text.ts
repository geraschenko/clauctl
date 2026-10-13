/** A tool call or result as `format` text: its one-line header, then its
 *  view's body blocks — a result block's first line after `⤷ `, its later
 *  lines and a plain block's lines indented two spaces. No wrapping (width
 *  is the reader's concern) and no generated ANSI. */

import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  type BodyLevel,
  oneLineHeader,
  type ToolBlock,
  type ToolViewContext,
  toolViewFor,
} from "./entry-view/index.ts";
import { TOOL_RESULT_GLYPH } from "./glyphs.ts";
import type { RenderToolResult } from "./render-types.ts";
import { PLAIN_STYLE } from "./style.ts";

/** Projected messages carry no cwd, so `format` paths are not
 *  cwd-relative (only `~`-abbreviated); no expand hint, since `format` has no toggle. */
// TDC: I'm confused by this. What do you mean by "projected messages"? Why do we not have cwd?
const FORMAT_CONTEXT: ToolViewContext = { cwd: undefined, style: PLAIN_STYLE };

/** The header line, then the body lines; `result` absent → the pending
 *  call. `maxChars` bounds each header part. */
export function toolTextLines(
  call: ToolCall,
  level: BodyLevel,
  maxChars: number,
  result?: RenderToolResult,
): string[] {
  const view = toolViewFor(call.name);
  const header = view.header(call.input, FORMAT_CONTEXT, result);
  return [
    oneLineHeader(call.name, header, result?.isError === true, maxChars),
    ...view.body(call.input, level, FORMAT_CONTEXT, result).flatMap(blockLines),
  ];
}

function blockLines(block: ToolBlock): string[] {
  const lines = block.text.split("\n");
  return lines.map((line, index) =>
    block.kind === "result" && index === 0
      ? `${TOOL_RESULT_GLYPH} ${line}`
      : line === ""
        ? ""
        : `  ${line}`,
  );
}
