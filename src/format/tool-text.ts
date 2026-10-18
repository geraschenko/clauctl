/** A tool call or result as `format` text: its one-line header, then its
 *  view's body blocks — a result block's first line after `⤷ `, its later
 *  lines and a plain block's lines indented two spaces. No wrapping (width
 *  is the reader's concern) and no generated ANSI; collapsed, lines are cut
 *  to `maxChars` except a conversation block's. */

import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  type ShownLevel,
  oneLineHeader,
  toolViewFor,
} from "../view/element-view/index.ts";
import type { RenderToolResult } from "../view/render-types.ts";
import { blockLines } from "../view/view-block-lines.ts";

import { PLAIN_STYLE } from "../view/style.ts";

/** The header line, then the body lines (none at "one-line"); `result`
 *  absent → the pending call. `maxChars` bounds the header line below "expanded". */
export function toolTextLines(
  call: ToolCall,
  level: ShownLevel,
  maxChars: number,
  result?: RenderToolResult,
): string[] {
  const { header, body } = toolViewFor(call.name).render(
    call.input,
    level,
    // `format`'s input (SDK messages) carries no cwd, so paths are only
    // `~`-abbreviated, not cwd-relative.
    { cwd: undefined, style: PLAIN_STYLE, toolName: call.name },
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
