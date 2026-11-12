/** How long a record took: the time from the record it follows to its own
 *  timestamp. A session entry follows its parent; an SDK message record,
 *  which has no parent uuid, follows the previous timestamped record. */

import type { SessionEntry } from "./file.ts";

/** Epoch ms of a record's ISO `timestamp` field; undefined when absent
 *  or unparsable (live-captured records may carry none). */
export function timestampMs(timestamp: unknown): number | undefined {
  if (typeof timestamp !== "string") {
    return undefined;
  }
  const parsed = Date.parse(timestamp);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Seconds from `earlierMs` to `laterMs`; undefined when either is
 *  unknown or the clock ran back. */
export function secondsSince(
  earlierMs: number | undefined,
  laterMs: number | undefined,
): number | undefined {
  return earlierMs !== undefined &&
    laterMs !== undefined &&
    laterMs >= earlierMs
    ? (laterMs - earlierMs) / 1000
    : undefined;
}

/** A session entry's duration: `secondsSince` its parent's timestamp. */
export function entryThinkingSeconds(
  entry: SessionEntry,
  timestampMsOf: (uuid: string) => number | undefined,
): number | undefined {
  const parentUuid = entry.parentUuid;
  return parentUuid === undefined || parentUuid === null
    ? undefined
    : secondsSince(timestampMsOf(parentUuid), timestampMs(entry.timestamp));
}

/** Records the entry's timestamp under its uuid (first wins, as
 *  entriesByUuid), for `entryThinkingSeconds` of its children; the
 *  counterpart of trackToolCalls. */
export function trackTimestamps(
  entry: SessionEntry,
  timestampMsByUuid: Map<string, number>,
): void {
  const entryTimestampMs = timestampMs(entry.timestamp);
  if (
    entry.uuid !== undefined &&
    entryTimestampMs !== undefined &&
    !timestampMsByUuid.has(entry.uuid)
  ) {
    timestampMsByUuid.set(entry.uuid, entryTimestampMs);
  }
}
