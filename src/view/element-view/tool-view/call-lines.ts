/** A call in claude's look, `Name(arg)`, after the sink's gutter: the
 *  line every sink shows for a tool call. */

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { hyperlink, sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { oneLine, oneLinePrefix } from "../../../core/generated/text.ts";
import { clipToWidth, wrapHeaderArg } from "../../style/index.ts";
import type { ShownLevel } from "../expansion-level.ts";
import type { ToolHeader, ToolViewContext } from "./tool-view.ts";

/** Lines a collapsed call wraps to. */
const COLLAPSED_CALL_LINES = 2;
/** Continuation indent of a wrapped call line and of the arg line under a
 *  description (claude's 6 columns, less the 2-column gutter). */
const CALL_CONTINUATION_INDENT = 4;

/** The call's lines; `didCut`: text was lost to the width or the line
 *  limit. One-line: one line, `→ outcome` after it (`→ error` for an
 *  error result without one). Collapsed: wrapped to 2 lines, `…)` when
 *  cut. Expanded: in full. A description takes the parentheses; above
 *  one-line the arg follows on its own line. The message's stop mark is
 *  not part of it: `renderTool` puts it before the first line. */
export function callLines(
  header: ToolHeader,
  level: Exclude<ShownLevel, "coalesced">,
  context: ToolViewContext,
  isError: boolean,
): { readonly lines: readonly string[]; readonly didCut: boolean } {
  const width = Math.max(1, context.width);
  const name = header.name ?? context.toolName;
  if (level === "one-line") {
    return oneLineCall(header, name, context, isError, width);
  }
  const maxLines = level === "expanded" ? Infinity : COLLAPSED_CALL_LINES;
  if (header.description !== undefined) {
    const wrapped = wrappedCall(
      name,
      header.description,
      context,
      width,
      maxLines,
    );
    if (header.arg === undefined) {
      return { lines: wrapped.lines, didCut: wrapped.truncated };
    }
    const argCapacity = Math.max(0, width - CALL_CONTINUATION_INDENT);
    const argLine = clipToWidth(
      oneLinePrefix(header.arg, argCapacity),
      argCapacity,
    );
    return {
      lines: [...wrapped.lines, " ".repeat(CALL_CONTINUATION_INDENT) + argLine],
      didCut: wrapped.truncated || argLine !== header.arg,
    };
  }
  const { arg } = header;
  if (arg === undefined) {
    const shownName = clipToWidth(name, width);
    return {
      lines: [context.style.bold(shownName)],
      didCut: shownName !== name,
    };
  }
  const wrapped = wrappedCall(name, arg, context, width, maxLines);
  // An OSC 8 file link around the arg, like claude, only when the arg
  // fits untouched on one line (the wrap's width math and the "…)" cut
  // assume no escape bytes). The wire payload is untrusted: a relative
  // target or control bytes in the arg (which would land inside the link
  // text) fall back to plain text.
  // eslint-disable-next-line no-control-regex
  const argHasControlChars = /[\u0000-\u001f\u007f-\u009f]/u.test(arg);
  if (
    header.link !== undefined &&
    isAbsolute(header.link) &&
    context.hyperlinks &&
    wrapped.fitsOnOneLine &&
    !argHasControlChars
  ) {
    return {
      lines: [
        `${context.style.bold(name)}(${hyperlink(arg, pathToFileURL(header.link).href)})`,
      ],
      didCut: false,
    };
  }
  return { lines: wrapped.lines, didCut: wrapped.truncated };
}

/** `Name(text)` wrapped to `maxLines`, `…)` when cut. `fitsOnOneLine`
 *  when `(text)` came through untouched. */
function wrappedCall(
  name: string,
  text: string,
  context: ToolViewContext,
  width: number,
  maxLines: number,
): { lines: string[]; fitsOnOneLine: boolean; truncated: boolean } {
  const wrapped = wrapHeaderArg(
    `(${text})`,
    width - visibleWidth(name),
    width - CALL_CONTINUATION_INDENT,
    maxLines,
  );
  // A single untruncated line is the input unchanged: the leading "("
  // keeps the first word non-empty, so wrapHeaderArg rejoins every
  // following word (empty ones included) with the space it split on.
  const fitsOnOneLine = !wrapped.truncated && wrapped.lines.length === 1;
  const lines = wrapped.lines.map((line, index) =>
    index === 0
      ? `${context.style.bold(name)}${line}`
      : `${" ".repeat(CALL_CONTINUATION_INDENT)}${line}`,
  );
  if (wrapped.truncated) {
    // Truncation implies the line limit was reached, so the last line is
    // an unstyled continuation line: safe to slice by column.
    const last = lines.length - 1;
    lines[last] =
      `${sliceByColumn(lines[last]!, 0, Math.max(0, width - 2), true)}…)`;
  }
  return { lines, fitsOnOneLine, truncated: wrapped.truncated };
}

/** `Name(text) → outcome` on one line: the text is cut first, then the
 *  whole line. */
function oneLineCall(
  header: ToolHeader,
  name: string,
  context: ToolViewContext,
  isError: boolean,
  width: number,
): { readonly lines: readonly [string]; readonly didCut: boolean } {
  const text = header.description ?? header.arg;
  const outcome = header.outcome ?? (isError ? "error" : undefined);
  const tail = outcome === undefined ? "" : ` → ${oneLine(outcome)}`;
  const plainName = oneLine(name);
  if (text === undefined) {
    const line = `${plainName}${tail}`;
    return visibleWidth(line) <= width
      ? { lines: [`${context.style.bold(plainName)}${tail}`], didCut: false }
      : { lines: [clipToWidth(line, width)], didCut: true };
  }
  const shownText = oneLine(text);
  const room = width - visibleWidth(`${plainName}()${tail}`);
  if (visibleWidth(shownText) <= room) {
    return {
      lines: [`${context.style.bold(plainName)}(${shownText})${tail}`],
      didCut: shownText !== text,
    };
  }
  if (room >= 2) {
    return {
      lines: [
        `${context.style.bold(plainName)}(${clipToWidth(shownText, room)})${tail}`,
      ],
      didCut: true,
    };
  }
  return {
    lines: [clipToWidth(`${plainName}(${shownText})${tail}`, width)],
    didCut: true,
  };
}
