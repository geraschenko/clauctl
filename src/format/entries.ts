/**
 * `format entries`: one summary line per canonical session entry — uuid
 * column (the displayUuid seam), type, the entry row's one-line summary,
 * and its size right-aligned at the width. A line depends on the stream
 * before it only through the tool calls that let a tool_result name its
 * tool and the timestamps an entry's duration counts from, which
 * `EntryFormatter` tracks; canonicalization happens upstream.
 */

import type { SessionEntry } from "../core/session/file.ts";
import { formatSize, padEndCodePoints } from "../core/generated/text.ts";
import { displayUuid } from "../core/uuid.ts";
import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import { type ExpansionLevel } from "../view/element-view/index.ts";
import {
  type EntryRow,
  entryRow,
  entryRowView,
} from "../view/entry-row/index.ts";
import {
  entryThinkingSeconds,
  trackTimestamps,
} from "../core/session/record-time.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../core/session/track-tool-calls.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";

export type EntryFormatOptions = Readonly<{
  /** Prefix each line with the entry timestamp. */
  timestamps: boolean;
  /** Append the raw entry JSON after the summary. */
  full: boolean;
  /** Line width budget; the summary is truncated to fit. */
  width: number;
}>;

/** The defaults `format entries` applies for omitted flags, and what tail
 *  renders with — shared so the two cannot diverge. */
export const DEFAULT_ENTRY_FORMAT_OPTIONS: EntryFormatOptions = {
  timestamps: false,
  full: false,
  width: DEFAULT_FORMAT_WIDTH,
};

/** displayUuid width; blank-padded for uuid-less entries so columns align. */
const UUID_COLUMN_WIDTH = 8;
/** The longest common short types; long bookkeeping names overflow. */
const TYPE_COLUMN_WIDTH = 10;
/** ISO-8601 with milliseconds and Z, as both writers stamp it. */
const TIMESTAMP_COLUMN_WIDTH = 24;
/** Never truncate a summary below something recognizable, however deep the
 *  prefix columns cut into a narrow width. */
const MIN_SUMMARY_CHARS = 16;

/** `format entries` dumps every record: the presentation policy does not
 *  apply. */
const EVERY_ELEMENT_LEVEL = (): ExpansionLevel => "one-line";

function stringField(entry: SessionEntry, key: string): string {
  const value = entry[key];
  return typeof value === "string" ? value : "";
}

/** Formats a stream of canonical entries, one line each. */
export class EntryFormatter {
  private readonly options: EntryFormatOptions;
  private readonly toolCalls = new Map<string, ToolCall>();
  private readonly timestampMsByUuid = new Map<string, number>();
  /** The last printed thought block's message id (`markContinuedThinking`). */
  private lastThoughtMessageId: string | undefined;

  constructor(options: EntryFormatOptions) {
    this.options = options;
  }

  /** The entry's line, newline included, given the entries pushed before
   *  it. */
  push(entry: SessionEntry): string {
    const thinkingSeconds = entryThinkingSeconds(entry, (uuid) =>
      this.timestampMsByUuid.get(uuid),
    );
    // EVERY_ELEMENT_LEVEL never hides, so every entry has a row.
    const row = entryRow(
      entry,
      thinkingSeconds,
      (toolCallId) => this.toolCalls.get(toolCallId),
      EVERY_ELEMENT_LEVEL,
      this.lastThoughtMessageId,
    )!;
    this.lastThoughtMessageId = row.lastThoughtMessageId;
    const line = formatEntryLine(entry, row, this.options);
    trackToolCalls(entry, this.toolCalls);
    trackTimestamps(entry, this.timestampMsByUuid);
    return `${line}\n`;
  }
}

/** One line: `<displayUuid(uuid) | blank-padded> <type> <summary> <size>`,
 *  the size right-aligned at `options.width` (the line overflows rather
 *  than shrink the summary below MIN_SUMMARY_CHARS; a 0 size shows no
 *  column at all), without a trailing newline; the summary is `row`'s
 *  first line. */
function formatEntryLine(
  entry: SessionEntry,
  row: EntryRow,
  options: EntryFormatOptions,
): string {
  const columns: string[] = [];
  if (options.timestamps) {
    columns.push(
      stringField(entry, "timestamp").padEnd(TIMESTAMP_COLUMN_WIDTH),
    );
  }
  columns.push(
    typeof entry.uuid === "string"
      ? displayUuid(entry.uuid).padEnd(UUID_COLUMN_WIDTH)
      : " ".repeat(UUID_COLUMN_WIDTH),
  );
  const type = typeof entry.type === "string" ? entry.type : "unknown";
  columns.push(type.padEnd(TYPE_COLUMN_WIDTH));
  const head = `${columns.join(" ")} `;
  const sizeColumn = row.size === 0 ? "" : ` ${formatSize(row.size)}`;
  const bodyWidth = options.width - sizeColumn.length;
  const summary =
    entryRowView
      .render(row, {
        style: PLAIN_STYLE,
        width: Math.max(bodyWidth - head.length, MIN_SUMMARY_CHARS),
        markdownTheme: undefined,
        hyperlinks: false,
      })
      .elementLines.flat()[0] ?? "";
  const body = `${head}${summary}`.trimEnd();
  const line =
    sizeColumn === ""
      ? body
      : `${padEndCodePoints(body, bodyWidth)}${sizeColumn}`;
  return options.full ? `${line} ${JSON.stringify(entry)}` : line;
}
