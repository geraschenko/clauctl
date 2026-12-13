// How the fold takes the cache expiry estimate from assistant entries
// (docs/specs/cache-timer.md).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent, AgentState } from "../protocol/index.ts";
import { entryIdN } from "../id-fixtures.ts";
import type { SessionEntry } from "../session/file.ts";
import {
  announcedA,
  assistantQuery,
  entryEvent,
  fileOpenA,
  rescan,
  sdkFrameEvent,
  SESSION_ID_A,
  stateAfter,
} from "./agent-event-fixtures.ts";
import { querySession } from "./selectors.ts";

const NOON_MS = Date.parse("2026-12-12T12:00:00.000Z");
const HOUR_MS = 3_600_000;

/** Assistant entry `n`, timed `minutesAfterNoon`, whose usage wrote
 *  `oneHourTokens` to the 1-hour cache. */
const cacheWritingEntryEvent = (
  n: number,
  minutesAfterNoon: number,
  oneHourTokens: number,
): AgentEvent =>
  entryEvent({
    type: "assistant",
    uuid: entryIdN(n),
    timestamp: new Date(NOON_MS + minutesAfterNoon * 60_000).toISOString(),
    message: {
      role: "assistant",
      usage: {
        cache_creation: {
          ephemeral_5m_input_tokens: 0,
          ephemeral_1h_input_tokens: oneHourTokens,
        },
      },
    },
  } as SessionEntry);

const openA: AgentState = stateAfter(announcedA, fileOpenA);

test("each cache-writing assistant entry moves the estimate; one that wrote nothing leaves it", () => {
  assert.equal(querySession(openA)?.cacheExpiryEstimateMs, undefined);
  const stateAfterWrite = stateAfter(openA, [cacheWritingEntryEvent(1, 0, 10)]);
  assert.equal(
    querySession(stateAfterWrite)?.cacheExpiryEstimateMs,
    NOON_MS + HOUR_MS,
  );
  const stateAfterRead = stateAfter(stateAfterWrite, [
    cacheWritingEntryEvent(2, 5, 0),
  ]);
  assert.equal(
    querySession(stateAfterRead)?.cacheExpiryEstimateMs,
    NOON_MS + HOUR_MS,
  );
  const stateAfterSecondWrite = stateAfter(stateAfterRead, [
    cacheWritingEntryEvent(3, 17, 10),
  ]);
  assert.equal(
    querySession(stateAfterSecondWrite)?.cacheExpiryEstimateMs,
    NOON_MS + 17 * 60_000 + HOUR_MS,
  );
});

test("an entry of an unsettled file still moves the estimate, and a frame does not", () => {
  // Frame 2 has no entry yet, so the file is unsettled when entry 1 arrives.
  const agentState = stateAfter(openA, [
    assistantQuery(1),
    assistantQuery(2),
    cacheWritingEntryEvent(1, 0, 10),
  ]);
  assert.equal(
    querySession(agentState)?.cacheExpiryEstimateMs,
    NOON_MS + HOUR_MS,
  );
  // A frame with a timestamp and a cache write of its own changes nothing.
  const timedFrame = sdkFrameEvent("assistant", {
    uuid: entryIdN(3),
    session_id: SESSION_ID_A,
    timestamp: new Date(NOON_MS + 30 * 60_000).toISOString(),
    message: {
      role: "assistant",
      content: [],
      usage: {
        cache_creation: {
          ephemeral_5m_input_tokens: 0,
          ephemeral_1h_input_tokens: 10,
        },
      },
    },
  });
  assert.equal(
    querySession(stateAfter(openA, [timedFrame]))?.cacheExpiryEstimateMs,
    undefined,
  );
  assert.equal(
    querySession(stateAfter(agentState, [timedFrame]))?.cacheExpiryEstimateMs,
    NOON_MS + HOUR_MS,
  );
});

test("a same-file rescan keeps the estimate", () => {
  const agentState = stateAfter(openA, [
    cacheWritingEntryEvent(1, 0, 10),
    rescan(SESSION_ID_A, 2),
  ]);
  assert.equal(
    querySession(agentState)?.cacheExpiryEstimateMs,
    NOON_MS + HOUR_MS,
  );
});
