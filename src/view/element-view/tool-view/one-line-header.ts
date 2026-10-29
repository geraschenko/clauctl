/** A tool header as one line, `[Name: description — arg → outcome]`: the
 *  form of every sink without room for a body (the tree, `format entries`)
 *  and the first line of a `format` call or result. */

import { visibleWidth } from "@earendil-works/pi-tui";
import { oneLine } from "../../../core/generated/text.ts";
import type { ToolHeader } from "./tool-view.ts";

/** The order parts are clipped in when the header is over budget. */
const CLIP_ORDER = ["arg", "description", "outcome"] as const;
type Detail = (typeof CLIP_ORDER)[number];
type Details = Partial<Record<Detail, string>>;

/** At most `maxChars` display columns, brackets and separators included;
 *  absent parts and their separators are omitted. The stop mark comes
 *  first and is never cut. Over budget, the parts
 *  are clipped in CLIP_ORDER, then the name (a part with under two columns
 *  left is dropped). An error result without a view-set outcome reads
 *  `→ error`. */
export function oneLineHeader(
  toolName: string,
  header: ToolHeader,
  isError: boolean,
  maxChars: number,
): string {
  if (header.stopMark === undefined) {
    return bracketedHeader(toolName, header, isError, maxChars);
  }
  return `${header.stopMark} ${bracketedHeader(
    toolName,
    header,
    isError,
    maxChars - visibleWidth(header.stopMark) - 1,
  )}`;
}

function bracketedHeader(
  toolName: string,
  header: ToolHeader,
  isError: boolean,
  maxChars: number,
): string {
  const name = oneLine(header.name ?? toolName);
  const outcome = header.outcome ?? (isError ? "error" : undefined);
  const fullDetails: Details = {
    arg: header.arg === undefined ? undefined : oneLine(header.arg),
    description:
      header.description === undefined
        ? undefined
        : oneLine(header.description),
    outcome: outcome === undefined ? undefined : oneLine(outcome),
  };
  const fittedDetails = CLIP_ORDER.reduce(
    (details, part) => clipPart(name, details, part, maxChars),
    fullDetails,
  );
  if (overflowOf(name, fittedDetails, maxChars) <= 0) {
    return assemble(name, fittedDetails);
  }
  // Under `[` + one name character + `…]`, the bracketed name is cut hard.
  const namePrefix = cutToWidth(name, maxChars - 3);
  return namePrefix === ""
    ? cutToWidth(`[${name}]`, maxChars)
    : `[${namePrefix}…]`;
}

/** `details` with `part` clipped by as much as the header is over budget;
 *  unchanged when it fits. */
function clipPart(
  name: string,
  details: Details,
  part: Detail,
  maxChars: number,
): Details {
  const overflow = overflowOf(name, details, maxChars);
  const text = details[part];
  if (overflow <= 0 || text === undefined) {
    return details;
  }
  const room = visibleWidth(text) - overflow;
  return { ...details, [part]: room < 2 ? undefined : clipToWidth(text, room) };
}

/** Columns the assembled header exceeds `maxChars` by (≤ 0: it fits). */
function overflowOf(name: string, details: Details, maxChars: number): number {
  return visibleWidth(assemble(name, details)) - maxChars;
}

function assemble(
  name: string,
  { arg, description, outcome }: Details,
): string {
  const namedParts = [description, arg].filter(
    (part): part is string => part !== undefined,
  );
  const withDetails =
    namedParts.length === 0 ? name : `${name}: ${namedParts.join(" — ")}`;
  return outcome === undefined
    ? `[${withDetails}]`
    : `[${withDetails} → ${outcome}]`;
}

/** `text` in at most `width` columns, ending in `…` when cut. Plain text:
 *  pi-tui's truncateToWidth adds ANSI resets, which `format` must not. */
function clipToWidth(text: string, width: number): string {
  return visibleWidth(text) <= width ? text : `${cutToWidth(text, width - 1)}…`;
}

/** The longest prefix of `text` within `width` columns. */
function cutToWidth(text: string, width: number): string {
  let prefix = "";
  let used = 0;
  for (const char of text) {
    used += visibleWidth(char);
    if (used > width) {
      break;
    }
    prefix += char;
  }
  return prefix;
}
