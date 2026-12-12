import assert from "node:assert/strict";
import { test } from "node:test";
import { entryCacheExpiryEstimateMs } from "./cache-expiry.ts";
import type { SessionEntry } from "./file.ts";

const ENTRY_TIMESTAMP = "2026-12-12T12:00:00.000Z";
const ENTRY_TIMESTAMP_MS = Date.parse(ENTRY_TIMESTAMP);

/** An assistant entry whose usage wrote the given cache tokens. */
function cacheWritingEntry(
  cacheCreation: object | undefined,
  entryFields: Partial<SessionEntry> = {},
): SessionEntry {
  return {
    type: "assistant",
    timestamp: ENTRY_TIMESTAMP,
    message: {
      role: "assistant",
      usage: {
        input_tokens: 1,
        ...(cacheCreation !== undefined && { cache_creation: cacheCreation }),
      },
    },
    ...entryFields,
  } as SessionEntry;
}

test("the estimate is the entry's timestamp plus the lifetime its usage wrote", () => {
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry({
        ephemeral_5m_input_tokens: 0,
        ephemeral_1h_input_tokens: 10,
      }),
    ),
    ENTRY_TIMESTAMP_MS + 3_600_000,
  );
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry({
        ephemeral_5m_input_tokens: 10,
        ephemeral_1h_input_tokens: 0,
      }),
    ),
    ENTRY_TIMESTAMP_MS + 300_000,
  );
  // Both written: the shorter lifetime.
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry({
        ephemeral_5m_input_tokens: 10,
        ephemeral_1h_input_tokens: 10,
      }),
    ),
    ENTRY_TIMESTAMP_MS + 300_000,
  );
});

test("no estimate without a cache write, a timestamp, or a main-thread assistant", () => {
  const oneHourCacheCreation = {
    ephemeral_5m_input_tokens: 0,
    ephemeral_1h_input_tokens: 10,
  };
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry({
        ephemeral_5m_input_tokens: 0,
        ephemeral_1h_input_tokens: 0,
      }),
    ),
    undefined,
  );
  assert.equal(
    entryCacheExpiryEstimateMs(cacheWritingEntry(undefined)),
    undefined,
  );
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry(oneHourCacheCreation, { timestamp: undefined }),
    ),
    undefined,
  );
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry(oneHourCacheCreation, { isSidechain: true }),
    ),
    undefined,
  );
  assert.equal(
    entryCacheExpiryEstimateMs(
      cacheWritingEntry(oneHourCacheCreation, { type: "user" }),
    ),
    undefined,
  );
});
