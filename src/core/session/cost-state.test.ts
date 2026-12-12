import assert from "node:assert/strict";
import { test } from "node:test";
import { costStateSessionTotals } from "./cost-state.ts";
import type { SessionEntry } from "./file.ts";

/** A `cost-state` entry as CLI 2.1.34x writes it (one captured by
 *  docs/derisk/session-totals/probe-classifier-live.ts). */
const COST_STATE = {
  type: "cost-state",
  sessionId: "29250bab-ddb3-4722-b995-0a272565bbec",
  totalCostUSD: 0.0402344,
  totalAPIDuration: 5526,
  totalAPIDurationWithoutRetries: 5523,
  totalToolDuration: 0,
  totalLinesAdded: 3,
  totalLinesRemoved: 1,
  totalDuration: 5734,
  startTime: 1797036290979,
  modelUsage: {
    "claude-haiku-4-5-20251001": {
      inputTokens: 18,
      outputTokens: 442,
      thinkingTokens: 281,
      cacheReadInputTokens: 15884,
      cacheCreationInputTokens: 18209,
      cacheCreationEphemeral5mInputTokens: 0,
      cacheCreationEphemeral1hInputTokens: 18209,
      webSearchRequests: 0,
      costUSD: 0.0402344,
    },
  },
  hasUnknownModelCost: false,
} as unknown as SessionEntry;

test("a cost-state entry's totals, with the file-only fields", () => {
  assert.deepEqual(costStateSessionTotals(COST_STATE), {
    source: "costState",
    totalCostUsd: 0.0402344,
    modelTotals: {
      "claude-haiku-4-5-20251001": {
        inputTokens: 18,
        outputTokens: 442,
        thinkingTokens: 281,
        cacheReadInputTokens: 15884,
        cacheCreationInputTokens: 18209,
        cacheCreationEphemeral5mInputTokens: 0,
        cacheCreationEphemeral1hInputTokens: 18209,
        webSearchRequests: 0,
        costUSD: 0.0402344,
      },
    },
    totalApiDurationMs: 5526,
    totalApiDurationWithoutRetriesMs: 5523,
    totalToolDurationMs: 0,
    totalDurationMs: 5734,
    totalLinesAdded: 3,
    totalLinesRemoved: 1,
    startTimeMs: 1797036290979,
    hasUnknownModelCost: false,
  });
});

test("no totals from another entry, or from a cost-state missing a field", () => {
  assert.equal(
    costStateSessionTotals({ type: "summary" } as SessionEntry),
    undefined,
  );
  const { totalCostUSD: _totalCostUSD, ...withoutTotal } =
    COST_STATE as unknown as Record<string, unknown>;
  assert.equal(
    costStateSessionTotals(withoutTotal as unknown as SessionEntry),
    undefined,
  );
  assert.equal(
    costStateSessionTotals({
      ...COST_STATE,
      modelUsage: { "claude-haiku-4-5-20251001": { inputTokens: 18 } },
    } as unknown as SessionEntry),
    undefined,
  );
});
