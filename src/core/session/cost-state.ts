/**
 * Reading the `cost-state` entry: the session totals the CLI saves in the
 * session file when a query ends, on a conversation switch and around a
 * compaction (docs/derisk/session-totals/FINDINGS.md).
 */

import type { ModelUsage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../generated/util.ts";
import type { SessionEntry } from "./file.ts";

/** The per-model fields of a `cost-state` entry. A result frame's
 *  `modelUsage` has the same fields, plus the model facts.
 *  tests/sdk/session-totals.test.ts compares the list with a live
 *  entry's keys. */
export const MODEL_TOTALS_FIELDS = [
  "inputTokens",
  "outputTokens",
  "thinkingTokens",
  "cacheReadInputTokens",
  "cacheCreationInputTokens",
  "cacheCreationEphemeral5mInputTokens",
  "cacheCreationEphemeral1hInputTokens",
  "webSearchRequests",
  "costUSD",
] as const satisfies readonly (keyof ModelUsage)[];

/** One model's share of a session's totals. */
export type ModelTotals = Readonly<
  Pick<ModelUsage, (typeof MODEL_TOTALS_FIELDS)[number]>
>;

/** The session totals a `cost-state` entry saves. The durations, line
 *  counts and start time are in no result frame.
 *  tests/sdk/session-totals.test.ts reads a live entry into this type. */
export interface CostStateSessionTotals {
  readonly source: "costState";
  /** The entry's `totalCostUSD`: the cost over every model. */
  readonly totalCostUsd: number;
  /** Keyed by model id as the CLI writes it, which can end in `[1m]`. */
  readonly modelTotals: Readonly<Record<string, ModelTotals>>;
  readonly totalApiDurationMs: number;
  readonly totalApiDurationWithoutRetriesMs: number;
  readonly totalToolDurationMs: number;
  readonly totalDurationMs: number;
  readonly totalLinesAdded: number;
  readonly totalLinesRemoved: number;
  /** When the CLI's cost ledger started, in epoch milliseconds. */
  readonly startTimeMs: number;
  /** The CLI had no price for some model, so the cost is an undercount. */
  readonly hasUnknownModelCost: boolean;
}

/** One model's totals, read from a value of a `cost-state` entry's
 *  `modelUsage`. Undefined unless every required field of `ModelUsage`
 *  is a number. */
function modelTotals(usage: unknown): ModelTotals | undefined {
  if (!isRecord(usage)) return undefined;
  const {
    inputTokens,
    outputTokens,
    thinkingTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    cacheCreationEphemeral5mInputTokens,
    cacheCreationEphemeral1hInputTokens,
    webSearchRequests,
    costUSD,
  } = usage;
  if (
    typeof inputTokens !== "number" ||
    typeof outputTokens !== "number" ||
    typeof cacheReadInputTokens !== "number" ||
    typeof cacheCreationInputTokens !== "number" ||
    typeof webSearchRequests !== "number" ||
    typeof costUSD !== "number"
  ) {
    return undefined;
  }
  return {
    inputTokens,
    outputTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    webSearchRequests,
    costUSD,
    ...(typeof thinkingTokens === "number" && { thinkingTokens }),
    ...(typeof cacheCreationEphemeral5mInputTokens === "number" && {
      cacheCreationEphemeral5mInputTokens,
    }),
    ...(typeof cacheCreationEphemeral1hInputTokens === "number" && {
      cacheCreationEphemeral1hInputTokens,
    }),
  };
}

/** The totals a `cost-state` entry saves. Undefined for any other entry,
 *  and for a `cost-state` entry that lacks one of the fields. */
export function costStateSessionTotals(
  entry: SessionEntry,
): CostStateSessionTotals | undefined {
  if (entry.type !== "cost-state") return undefined;
  const {
    totalCostUSD,
    totalAPIDuration,
    totalAPIDurationWithoutRetries,
    totalToolDuration,
    totalDuration,
    totalLinesAdded,
    totalLinesRemoved,
    startTime,
    hasUnknownModelCost,
    modelUsage,
  } = entry;
  if (
    typeof totalCostUSD !== "number" ||
    typeof totalAPIDuration !== "number" ||
    typeof totalAPIDurationWithoutRetries !== "number" ||
    typeof totalToolDuration !== "number" ||
    typeof totalDuration !== "number" ||
    typeof totalLinesAdded !== "number" ||
    typeof totalLinesRemoved !== "number" ||
    typeof startTime !== "number" ||
    typeof hasUnknownModelCost !== "boolean" ||
    !isRecord(modelUsage)
  ) {
    return undefined;
  }
  const modelTotalsById: Record<string, ModelTotals> = {};
  for (const [modelId, usage] of Object.entries(modelUsage)) {
    const totals = modelTotals(usage);
    if (totals === undefined) return undefined;
    modelTotalsById[modelId] = totals;
  }
  return {
    source: "costState",
    totalCostUsd: totalCostUSD,
    modelTotals: modelTotalsById,
    totalApiDurationMs: totalAPIDuration,
    totalApiDurationWithoutRetriesMs: totalAPIDurationWithoutRetries,
    totalToolDurationMs: totalToolDuration,
    totalDurationMs: totalDuration,
    totalLinesAdded,
    totalLinesRemoved,
    startTimeMs: startTime,
    hasUnknownModelCost,
  };
}
