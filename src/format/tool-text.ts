/** A tool call or result as `format` text: at coalesced its clause as a
 *  run line; otherwise its one-line header, then its view's body blocks —
 *  a result block's first line after `⤷ `, its later lines and a plain
 *  block's lines indented two spaces. No wrapping (width is the reader's
 *  concern) and no generated ANSI; collapsed, lines are cut to `maxChars`
 *  except a conversation block's. */

import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  type ShownLevel,
  oneLineHeader,
  renderingBody,
  type ToolRendering,
  toolViewFor,
} from "../view/element-view/index.ts";
import type { RenderToolResult } from "../view/render-types.ts";
import { blockLines } from "../view/view-block-lines.ts";
import { runLine } from "./run-line.ts";

import { PLAIN_STYLE } from "../view/style.ts";

/** The header line, then the body lines (none at "one-line"), or a run
 *  line at coalesced; `result` absent → the pending call. `maxChars`
 *  bounds the header line below "expanded". */
export function toolTextLines(
  call: ToolCall,
  level: ShownLevel,
  maxChars: number,
  result?: RenderToolResult,
): string[] {
  return toolRenderingLines(
    call.name,
    toolViewFor(call.name).render(
      call.input,
      level,
      // `format`'s input (SDK messages) carries no cwd, so paths are only
      // `~`-abbreviated, not cwd-relative.
      { cwd: undefined, style: PLAIN_STYLE, toolName: call.name },
      result,
    ),
    maxChars,
    result?.isError === true,
  );
}

/** A tool rendering as `format` lines (see file comment); a clause as a
 *  run of one. */
export function toolRenderingLines(
  toolName: string,
  rendering: ToolRendering,
  maxChars: number,
  isError: boolean,
): string[] {
  if (rendering.level === "coalesced") {
    return [runLine([rendering.coalescedClause])];
  }
  const { level, header } = rendering;
  return [
    oneLineHeader(
      toolName,
      header,
      isError,
      // Args JSON is omitted when the header shows every arg, so the
      // expanded header must not clip them.
      level === "expanded" ? Infinity : maxChars,
    ),
    ...renderingBody(rendering).flatMap((block) =>
      blockLines(
        block,
        level === "collapsed" && block.isConversation !== true
          ? maxChars
          : undefined,
      ),
    ),
  ];
}
