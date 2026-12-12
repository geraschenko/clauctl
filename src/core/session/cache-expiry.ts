/**
 * When the prompt cache is expected to expire, read from an assistant
 * entry: the lifetime its usage names, counted from its timestamp
 * (docs/derisk/cache-lifetime/FINDINGS.md).
 */

import { isRecord, numberField } from "../generated/util.ts";
import type { SessionEntry } from "./file.ts";
import { timestampMs } from "./record-time.ts";

// The two cache lifetimes. The API's `usage.cache_creation` names them
// in its fields `ephemeral_5m_input_tokens` and
// `ephemeral_1h_input_tokens`.
const FIVE_MINUTES_MS = 5 * 60_000;
const ONE_HOUR_MS = 60 * 60_000;

/** When the prompt cache is expected to expire after the request an
 *  assistant entry records, in epoch ms: the entry's `timestamp` plus
 *  the lifetime of the cache entries its usage says it wrote (5 minutes
 *  or 1 hour; the shorter when it wrote both). Undefined for any other
 *  entry, a sidechain entry, an entry with no parsable timestamp, and a
 *  request that wrote nothing to the cache (a synthetic assistant's
 *  usage is all zero). Entry shape pinned by
 *  tests/sdk/cache-expiry.test.ts. */
export function entryCacheExpiryEstimateMs(
  entry: SessionEntry,
): number | undefined {
  if (entry.type !== "assistant" || entry.isSidechain === true) {
    return undefined;
  }
  const entryTimestampMs = timestampMs(entry.timestamp);
  const usage = isRecord(entry.message) ? entry.message.usage : undefined;
  const cacheCreation = isRecord(usage) ? usage.cache_creation : undefined;
  if (entryTimestampMs === undefined) return undefined;
  if ((numberField(cacheCreation, "ephemeral_5m_input_tokens") ?? 0) > 0) {
    return entryTimestampMs + FIVE_MINUTES_MS;
  }
  if ((numberField(cacheCreation, "ephemeral_1h_input_tokens") ?? 0) > 0) {
    return entryTimestampMs + ONE_HOUR_MS;
  }
  return undefined;
}
