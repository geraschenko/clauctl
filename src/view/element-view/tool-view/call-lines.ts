/** A call in claude's look, `Name(arg)`, after the sink's gutter: the
 *  line every sink shows for a tool call. */

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { hyperlink, sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { oneLine, oneLinePrefix } from "../../../core/generated/text.ts";
import { clipToWidth, wrapHeaderArg } from "../../style/index.ts";
import type { LinesLevel } from "../expansion-level.ts";
import type { HeaderLink, ToolHeader, ToolViewContext } from "./tool-view.ts";

/** Lines a collapsed call wraps to. */
const COLLAPSED_CALL_LINES = 2;
/** Continuation indent of a wrapped call line and of the arg line under a
 *  description (claude's 6 columns, less the 2-column gutter). */
const CALL_CONTINUATION_INDENT = 4;

/** The call's lines; `didCut`: text was lost to the width or the line
 *  limit. One-line: one line, `→ outcome` after it (`→ error` for an
 *  error result without one). Collapsed: wrapped to 2 lines, `…)` when
 *  cut. Expanded: in full. A description takes the parentheses; above
 *  one-line the arg follows on its own line. Under `hyperlinks` the arg
 *  links to `header.link` at every level (`argLinker`). The message's stop
 *  mark is not part of it: `toolElementLines` puts it before the first
 *  line. */
export function callLines(
  header: ToolHeader,
  level: LinesLevel,
  context: ToolViewContext,
  isError: boolean,
): { readonly lines: readonly string[]; readonly didCut: boolean } {
  const width = Math.max(1, context.width);
  const name = header.name ?? context.toolName;
  const linkArg = argLinker(header, context.hyperlinks);
  if (level === "one-line") {
    return oneLineCall(header, name, context, isError, width, linkArg);
  }
  const maxLines = level === "expanded" ? Infinity : COLLAPSED_CALL_LINES;
  if (header.description !== undefined) {
    const wrapped = wrappedCall(
      name,
      header.description,
      context,
      width,
      maxLines,
      plainText,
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
      lines: [
        ...wrapped.lines,
        " ".repeat(CALL_CONTINUATION_INDENT) + linkArg(argLine),
      ],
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
  const wrapped = wrappedCall(name, arg, context, width, maxLines, linkArg);
  return { lines: wrapped.lines, didCut: wrapped.truncated };
}

/** Styles one shown piece of the header arg. */
type ArgPieceStyle = (piece: string) => string;

const plainText: ArgPieceStyle = (piece) => piece;

/** Wraps each shown piece of the arg (a wrapped line's share of it, a cut
 *  arg with its `…`) in its own OSC 8 span to the header's link target, so
 *  wrapping and cutting measure only plain text and every piece stays a
 *  whole span. Plain without hyperlinks or a safe target, and for an arg
 *  with control bytes, which would land inside the link text; newlines are
 *  exempt because the wrap breaks lines there, so none reaches a span. */
function argLinker(header: ToolHeader, hyperlinks: boolean): ArgPieceStyle {
  const href =
    !hyperlinks ||
    header.link === undefined ||
    header.arg === undefined ||
    hasControlChars(header.arg.replace(/\n/gu, ""))
      ? undefined
      : linkHref(header.link);
  return href === undefined
    ? plainText
    : (piece) => (piece === "" ? "" : hyperlink(piece, href));
}

/** The URL an OSC 8 link opens for `link`; undefined for a target the
 *  untrusted wire payload must not reach the terminal as: a URL that
 *  doesn't parse or isn't http(s), anything with control bytes (which
 *  `URL` would silently drop or the link would carry), or a relative path.
 *  A `file://` URL needs an absolute path, and resolving a relative one
 *  would rest on `ToolViewContext.cwd`, which is absent where the stream
 *  doesn't report it. Read, Write and Edit's schemas ask for an absolute
 *  `file_path` (their descriptions in scripts/claude-tools/tool-schemas.json),
 *  so only a call that disobeys them stays unlinked. */
function linkHref(link: HeaderLink): string | undefined {
  switch (link.kind) {
    case "file":
      return isAbsolute(link.path) && !hasControlChars(link.path)
        ? pathToFileURL(link.path).href
        : undefined;
    case "web": {
      const url = hasControlChars(link.url) ? null : URL.parse(link.url);
      return url !== null &&
        (url.protocol === "http:" || url.protocol === "https:")
        ? url.href
        : undefined;
    }
  }
}

function hasControlChars(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f]/u.test(text);
}

/** `Name(text)` wrapped to `maxLines`, `…)` when cut, each line's share
 *  of `text` styled by `styleText`. */
function wrappedCall(
  name: string,
  text: string,
  context: ToolViewContext,
  width: number,
  maxLines: number,
  styleText: ArgPieceStyle,
): { lines: string[]; truncated: boolean } {
  const wrapped = wrapHeaderArg(
    `(${text})`,
    width - visibleWidth(name),
    width - CALL_CONTINUATION_INDENT,
    maxLines,
  );
  const lastIndex = wrapped.lines.length - 1;
  const lines = wrapped.lines.map((line, index) => {
    const isFirst = index === 0;
    const lead = isFirst
      ? `${context.style.bold(name)}(`
      : " ".repeat(CALL_CONTINUATION_INDENT);
    // The wrap ran over "(text)": the first line starts with its "(", and
    // the last ends with its ")" unless the line limit cut it there.
    const textStart = isFirst ? 1 : 0;
    if (index === lastIndex && wrapped.truncated) {
      const leadWidth = isFirst
        ? visibleWidth(name) + 1
        : CALL_CONTINUATION_INDENT;
      const room = Math.max(0, width - leadWidth - 2);
      const kept = sliceByColumn(line.slice(textStart), 0, room, true);
      return `${lead}${styleText(`${kept}…`)})`;
    }
    const isClosed = index === lastIndex;
    const lineText = line.slice(textStart, isClosed ? -1 : undefined);
    return `${lead}${styleText(lineText)}${isClosed ? ")" : ""}`;
  });
  return { lines, truncated: wrapped.truncated };
}

/** `Name(text) → outcome` on one line: the text is cut first, down to
 *  nothing; an outcome too long to leave it any room is cut instead, and
 *  then the text. An arg (not a description) is styled by `styleArg`
 *  wherever any of it shows. */
function oneLineCall(
  header: ToolHeader,
  name: string,
  context: ToolViewContext,
  isError: boolean,
  width: number,
  styleArg: ArgPieceStyle,
): { readonly lines: readonly [string]; readonly didCut: boolean } {
  const text = header.description ?? header.arg;
  const styleText = header.description === undefined ? styleArg : plainText;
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
      lines: [
        `${context.style.bold(plainName)}(${styleText(shownText)})${tail}`,
      ],
      didCut: shownText !== text,
    };
  }
  if (room >= 2) {
    return {
      lines: [
        `${context.style.bold(plainName)}(${styleText(clipToWidth(shownText, room))})${tail}`,
      ],
      didCut: true,
    };
  }
  // No room beside the outcome: the text keeps the line and the outcome
  // takes what is left.
  const textRoom = width - visibleWidth(`${plainName}(`);
  if (textRoom < 2) {
    return {
      lines: [clipToWidth(`${plainName}(${shownText})${tail}`, width)],
      didCut: true,
    };
  }
  const lead = `${context.style.bold(plainName)}(`;
  const closeRoom = textRoom - visibleWidth(shownText);
  return {
    lines: [
      closeRoom >= 1
        ? `${lead}${styleText(shownText)}${clipToWidth(`)${tail}`, closeRoom)}`
        : `${lead}${styleText(clipToWidth(shownText, textRoom))}`,
    ],
    didCut: true,
  };
}
