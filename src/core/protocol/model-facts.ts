import type { ModelUsage } from "@anthropic-ai/claude-agent-sdk";

/** The fields of `ModelFacts`. A result frame's per-model fields are
 *  these and `MODEL_TOTALS_FIELDS`, and no others
 *  (tests/sdk/session-totals.test.ts). */
export const MODEL_FACTS_FIELDS = [
  "contextWindow",
  "maxOutputTokens",
  "canonicalModel",
  "provider",
  "costBasis",
] as const satisfies readonly (keyof ModelUsage)[];

/** What a result frame says about a model itself, beside its totals.
 *  These do not change while a model id stays the same, so the latest
 *  report for an id replaces the earlier one. */
export type ModelFacts = Readonly<
  Pick<ModelUsage, (typeof MODEL_FACTS_FIELDS)[number]>
>;
