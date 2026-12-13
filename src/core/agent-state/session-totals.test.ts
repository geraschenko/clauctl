// How the fold takes session totals and model facts from result frames
// and `cost-state` entries (docs/specs/session-totals.md).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent, AgentState } from "../protocol/index.ts";
import type { SessionId } from "../ids.ts";
import { entryIdN } from "../id-fixtures.ts";
import type { SessionEntry } from "../session/file.ts";
import {
  announcedA,
  assistantQuery,
  fileChanged,
  fileOpenA,
  queryChanged,
  rescan,
  scanComplete,
  SESSION_ID_A,
  SESSION_ID_B,
  sdkFrameEvent,
  stateAfter,
  uuidlessEntryEvent,
} from "./agent-event-fixtures.ts";
import { getSessionTotals } from "./selectors.ts";

const OPUS_USAGE = {
  inputTokens: 10,
  outputTokens: 20,
  cacheReadInputTokens: 30,
  cacheCreationInputTokens: 40,
  webSearchRequests: 0,
  costUSD: 1.5,
};

/** A result frame of `sessionId` reporting `totalCostUsd`, all of it on
 *  one model. */
const resultEvent = (
  totalCostUsd: number,
  nodeNumber: number,
  sessionId: SessionId = SESSION_ID_A,
): AgentEvent =>
  sdkFrameEvent(
    "result",
    {
      session_id: sessionId,
      total_cost_usd: totalCostUsd,
      modelUsage:
        totalCostUsd === 0
          ? {}
          : {
              "claude-opus-4-8[1m]": {
                ...OPUS_USAGE,
                costUSD: totalCostUsd,
                contextWindow: 1_000_000,
                maxOutputTokens: 64_000,
              },
            },
    },
    entryIdN(nodeNumber),
  );

/** A `cost-state` entry saving `totalCostUsd`. */
const costStateEvent = (totalCostUsd: number, nodeNumber: number): AgentEvent =>
  uuidlessEntryEvent(nodeNumber, {
    type: "cost-state",
    totalCostUSD: totalCostUsd,
    totalAPIDuration: 1,
    totalAPIDurationWithoutRetries: 1,
    totalToolDuration: 2,
    totalDuration: 3,
    totalLinesAdded: 4,
    totalLinesRemoved: 5,
    startTime: 6,
    hasUnknownModelCost: false,
    modelUsage: {
      "claude-opus-4-8[1m]": { ...OPUS_USAGE, costUSD: totalCostUsd },
    },
  } as unknown as SessionEntry);

const openA: AgentState = stateAfter(announcedA, fileOpenA);

test("a result frame's totals become the query session's, with the model's facts", () => {
  assert.equal(getSessionTotals(openA), undefined);
  const state = stateAfter(openA, [resultEvent(1.5, 1)]);
  assert.deepEqual(getSessionTotals(state), {
    source: "result",
    totalCostUsd: 1.5,
    modelTotals: { "claude-opus-4-8[1m]": OPUS_USAGE },
  });
  assert.deepEqual(state.modelFacts, {
    "claude-opus-4-8[1m]": {
      contextWindow: 1_000_000,
      maxOutputTokens: 64_000,
    },
  });
  assert.equal(
    stateAfter(state, [resultEvent(2.5, 2)]).sessions[SESSION_ID_A]
      ?.sessionTotals?.totalCostUsd,
    2.5,
  );
});

test("a zero total counts for a session with none and does not replace a known one", () => {
  const unspent = stateAfter(openA, [resultEvent(0, 1)]);
  assert.equal(getSessionTotals(unspent)?.totalCostUsd, 0);
  const crashed = stateAfter(openA, [resultEvent(1.5, 1), resultEvent(0, 2)]);
  assert.equal(getSessionTotals(crashed)?.totalCostUsd, 1.5);
  // A lower total that is not zero is what the CLI reports: it replaces.
  const resumed = stateAfter(openA, [resultEvent(1.5, 1), resultEvent(0.5, 2)]);
  assert.equal(getSessionTotals(resumed)?.totalCostUsd, 0.5);
});

test("a cost-state entry on a settled file is authoritative, and the last one remains", () => {
  const scanned = stateAfter(openA, [
    costStateEvent(3, 1),
    costStateEvent(4, 2),
  ]);
  const totals = getSessionTotals(scanned);
  assert.equal(totals?.source, "costState");
  assert.equal(totals?.totalCostUsd, 4);
  assert.equal(totals?.source === "costState" && totals.totalLinesAdded, 4);
  // After a result, the saved entry replaces the result's report.
  const saved = stateAfter(scanned, [resultEvent(5, 3), costStateEvent(5, 4)]);
  assert.equal(getSessionTotals(saved)?.source, "costState");
  // The zero guard is for results only: a saved 0 replaces the total.
  assert.equal(
    getSessionTotals(stateAfter(saved, [costStateEvent(0, 5)]))?.totalCostUsd,
    0,
  );
  // Another entry says nothing about the totals.
  assert.equal(
    getSessionTotals(stateAfter(saved, [uuidlessEntryEvent(6)]))?.totalCostUsd,
    5,
  );
});

test("while the query stream is ahead of the file, a cost-state entry counts only when its total is higher", () => {
  const ahead = stateAfter(openA, [resultEvent(5, 1), assistantQuery(2)]);
  // Not higher: a result after it in the merge order may be the known one.
  for (const savedTotal of [4, 5]) {
    const state = stateAfter(ahead, [costStateEvent(savedTotal, 3)]);
    assert.equal(getSessionTotals(state)?.source, "result");
    assert.equal(getSessionTotals(state)?.totalCostUsd, 5);
  }
  // Higher: newer than the known result, whether or not a result follows.
  const state = stateAfter(ahead, [costStateEvent(6, 3)]);
  assert.equal(getSessionTotals(state)?.source, "costState");
  assert.equal(getSessionTotals(state)?.totalCostUsd, 6);
  // With no total known, any saved one counts.
  const unreported = stateAfter(openA, [
    assistantQuery(2),
    costStateEvent(4, 3),
  ]);
  assert.equal(getSessionTotals(unreported)?.totalCostUsd, 4);
});

test("/clear: the new session starts at the result's 0 and the model facts stay", () => {
  const spent = stateAfter(openA, [resultEvent(1.5, 1)]);
  const cleared = stateAfter(spent, [
    queryChanged(SESSION_ID_B),
    resultEvent(0, 2, SESSION_ID_B),
  ]);
  assert.deepEqual(getSessionTotals(cleared), {
    source: "result",
    totalCostUsd: 0,
    modelTotals: {},
  });
  assert.equal(cleared.modelFacts["claude-opus-4-8[1m]"]?.contextWindow, 1e6);
  // The follower's move to the new file leaves the new session's totals.
  const followed = stateAfter(cleared, [
    fileChanged(SESSION_ID_B),
    scanComplete,
  ]);
  assert.equal(getSessionTotals(followed)?.totalCostUsd, 0);
});

test("a result naming another model adds its facts beside the known ones", () => {
  const state = stateAfter(openA, [
    resultEvent(1.5, 1),
    sdkFrameEvent(
      "result",
      {
        total_cost_usd: 2,
        modelUsage: {
          "claude-haiku-4-5": {
            ...OPUS_USAGE,
            contextWindow: 200_000,
            maxOutputTokens: 32_000,
          },
        },
      },
      entryIdN(2),
    ),
  ]);
  assert.deepEqual(Object.keys(state.modelFacts).sort(), [
    "claude-haiku-4-5",
    "claude-opus-4-8[1m]",
  ]);
  assert.deepEqual(Object.keys(getSessionTotals(state)!.modelTotals), [
    "claude-haiku-4-5",
  ]);
});

test("a same-file rescan keeps the totals", () => {
  const state = stateAfter(openA, [
    resultEvent(1.5, 1),
    rescan(SESSION_ID_A, 2),
  ]);
  assert.equal(getSessionTotals(state)?.totalCostUsd, 1.5);
});
