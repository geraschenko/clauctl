import type {
  CostStateSessionTotals,
  ModelTotals,
} from "../session/cost-state.ts";

/** What a session has spent so far, as the CLI estimates it at list
 *  prices. A value is one report of the CLI's running totals, from a
 *  result frame or from a `cost-state` entry; fields of two reports are
 *  never mixed. The totals include the session's sub-agents,
 *  and a fork's include its parent's, so totals of different sessions do
 *  not add up. */
export type SessionTotals = ResultSessionTotals | CostStateSessionTotals;

/** The totals a result frame of the query reported. */
export interface ResultSessionTotals {
  readonly source: "result";
  /** The frame's `total_cost_usd`: the cost over every model. */
  readonly totalCostUsd: number;
  /** Keyed by model id as the CLI reports it, which can end in `[1m]`. */
  readonly modelTotals: Readonly<Record<string, ModelTotals>>;
}
