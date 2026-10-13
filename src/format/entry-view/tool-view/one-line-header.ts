/** A tool header as one line, `[Name: description — arg → outcome]`: the
 *  form of every sink without room for a body (the tree, `format entries`)
 *  and the first line of a `format` call or result. */

import { oneLine, truncateText } from "../../../core/generated/text.ts";
import type { ToolHeader } from "./tool-view.ts";

/** Absent parts and their separators are omitted; each part but the name
 *  is one-lined and truncated to `maxChars`. An error result without a
 *  view-set outcome reads `→ error`. */
export function oneLineHeader(
  toolName: string,
  header: ToolHeader,
  isError: boolean,
  maxChars: number,
): string {
  const clip = (part: string): string => truncateText(oneLine(part), maxChars);
  const outcome = header.outcome ?? (isError ? "error" : undefined);
  const details = [header.description, header.arg]
    .filter((part): part is string => part !== undefined)
    // TDC: what is the meaning of maxChars? This makes no sense. It's supposed to be the maxChars from src/format/entry-view/entry-view.ts, which is something like the terminal width. If we _concatenate_ different things of length at most maxChars, obviously that's going to be too long. This is very sloppy.
    .map(clip)
    .join(" — ");
  const name = header.name ?? toolName;
  const withDetails = details === "" ? name : `${name}: ${details}`;
  return outcome === undefined
    ? `[${withDetails}]`
    // TDC: huh? How can you clip at maxChars here without taking into consideration the size of withDetails?
    : `[${withDetails} → ${clip(outcome)}]`;
}
