# Usage sketch: session totals

The type design for `session-totals.md`, shown at the call sites it
changes. Design docs: none governs this change. It adds no resource with
several clients (actor pattern) and no component, message or key
(component pattern); the footer keeps rendering from the folded
`AgentState`.

## Types

```ts
// src/core/protocol/session-totals.ts (new; exported from the protocol barrel)
import type { ModelUsage } from "@anthropic-ai/claude-agent-sdk";

/** What a session has spent so far, as the CLI estimates it at list
 *  prices: one report of its running totals, whole, from a result frame
 *  or from a `cost-state` entry. They include the session's sub-agents,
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

// The three declarations below live in src/core/session/cost-state.ts.

/** The totals the CLI saved in the session file, with what only the
 *  file records. */
export interface CostStateSessionTotals {
  readonly source: "costState";
  readonly totalCostUsd: number;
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

/** The fields of `ModelTotals`, which are exactly a `cost-state` entry's
 *  per-model fields. Keeper: tests/sdk/session-totals.test.ts compares
 *  them with a live entry's and a live result's keys. */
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

// src/core/protocol/model-facts.ts
/** The fields of `ModelFacts`: with `MODEL_TOTALS_FIELDS`, every
 *  per-model field of a result frame (same keeper). Added in
 *  implementation; see the spec's Tensions. */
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
```

```ts
// src/core/protocol/session-state.ts
export interface SessionState {
  // …
  readonly lastUsage?: NonNullableUsage;
  readonly model?: string;
  /** The session's totals as last reported: by a result frame of the
   *  query or by a `cost-state` entry. An entry on an unsettled file
   *  counts only when its total is higher. Absent
   *  until either arrives. */
  readonly sessionTotals?: SessionTotals;
  // …
}
```

```ts
// src/core/protocol/agent-state.ts
export interface AgentState {
  // …
  /** By model id (the key of a result frame's `modelUsage`): what result
   *  frames have said about each model. Not per session: a model's
   *  context window does not depend on which session used it, so it
   *  survives a `/clear`. Empty until the first result of a daemon run;
   *  a `cost-state` entry carries none of it. */
  readonly modelFacts: Readonly<Record<string, ModelFacts>>;
}
```

## Reading the two sources

```ts
// src/core/session/cost-state.ts (new), with `CostStateSessionTotals`,
// `ModelTotals` and `MODEL_TOTALS_FIELDS`: the session directory may
// not import the protocol directory, so the types live here and the
// protocol barrel re-exports them.
/** The totals a `cost-state` entry saves; undefined for any other entry
 *  and for a `cost-state` entry that lacks one of the fields. Shape
 *  pinned by tests/sdk/session-totals.test.ts. */
export function costStateSessionTotals(
  entry: SessionEntry,
): CostStateSessionTotals | undefined;
```

```ts
// src/core/agent-state/frame-evidence.ts
/** A result frame's running totals and what it says about each model it
 *  names, read in one pass (tests/sdk/session-totals.test.ts). */
function resultReport(frame: SDKResultMessage): {
  readonly sessionTotals: ResultSessionTotals;
  readonly modelFacts: Readonly<Record<string, ModelFacts>>;
};

/** After the observation: per-session evidence from top-level frames
 *  (usage, model, totals). Renamed from `withModelAndUsage`. */
export function withFrameEvidence(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sdkFrame" }>,
): AgentState {
  // … assistant and compact_boundary as today …
  if (frame.type === "result") {
    const report = resultReport(frame);
    // A zero does not replace a known total: the SDK type docs say a
    // crash or startup-error result may carry zeroes (no test produces
    // one). A session with no total takes it: the result of a `/clear`
    // turn reports a true 0 (tests/sdk/session-totals.test.ts).
    const sessionTotals =
      report.sessionTotals.totalCostUsd === 0 &&
      session.sessionTotals !== undefined
        ? session.sessionTotals
        : report.sessionTotals;
    return withSession(
      {
        ...state,
        modelFacts: { ...state.modelFacts, ...report.modelFacts },
      },
      asSessionId(frame.session_id),
      { ...session, sessionTotals },
    );
  }
  return state;
}
```

```ts
// src/core/agent-state/fold-session-entry.ts, inside `if (sessionSettled(…))`
const sessionTotals = costStateSessionTotals(event.entry);
session = {
  ...sessionWithoutUsageAndModel,
  ...(usage !== undefined && { lastUsage: usage }),
  ...(model !== undefined && { model }),
  ...(sessionTotals !== undefined && { sessionTotals }),
};
```

`sessionTotals` is not stripped with `lastUsage` and `model` there: an
entry that is not a `cost-state` says nothing about the totals, so the
last known ones stay.

## Selectors and footer

```ts
// src/core/agent-state/selectors.ts (exported from the agent-state barrel)
/** The query session's totals; undefined until the CLI has reported any. */
export const sessionTotals = (state: AgentState): SessionTotals | undefined =>
  querySession(state)?.sessionTotals;
```

```ts
// src/view/style/format-usd.ts (new; exported from the style barrel)
/** A dollar amount to the cent: 1.2345 → "$1.23". */
export function formatUsd(amountUsd: number): string;
```

```ts
// src/tui/components/footer.ts, statusLine
//   ⏸ manual   context 86k • cache 97%|92% • $1.23 • claude-opus-4-8 • high
/** How much of the session's input the prompt cache served, over every
 *  model the totals name; undefined when they count no input. */
function sessionCacheShare(totals: SessionTotals): number | undefined;
// … after the cache part:
const totals = sessionTotals(this.state);
if (totals !== undefined) {
  rightParts.push(ANSI_STYLE.grey(formatUsd(totals.totalCostUsd)));
}
```

## Tests

- `tests/sdk/session-totals.test.ts` (free, shim), from the probes: a
  resumed query's result continues the saved total; `cost-state` is
  written when a query ends and not between turns; `/clear` saves the
  old session's total and the new session starts at 0; a fork starts
  from its parent's total; a rewind keeps it; a sub-agent's requests are
  in it; the entry's shape is what `costStateSessionTotals` reads.
- `src/core/session/cost-state.test.ts`,
  `src/core/agent-state/session-totals.test.ts` (result frame; `cost-state` entry settled and unsettled;
  `/clear`; a rescan),
  `footer.test.ts`, `format-usd.test.ts`.
- The glossary gains **session totals**.

## Settled with Anton (2026-12-11)

- A `cost-state` entry counts once the file is settled, and is then
  authoritative: the rule for all evidence from the session file.
  Amended 2026-12-12: on an unsettled file it counts when its total is
  higher than the known one, so a saved total is not lost when no
  result follows.
- A result that reports a total of 0 does not replace a known total; it
  counts when the session has none.
- `totalCostUsd`, matching both sources' names. `SessionTotals` keeps
  its name: with the file's durations and line counts in it, "totals"
  is what it holds.
- `withModelAndUsage` becomes `withFrameEvidence`; two decimals.
- Keep the union of the two sources' data, not the intersection, and
  take the context window from the result.

## Friction list

1. **Why the two sources are variants and not merged into one record.**
   Merging per field would keep, after a result, the durations and line
   counts of the last `cost-state` beside a newer cost. The record would
   mix two moments and a reader could not tell. As variants, each value
   is one report, whole, and names its source. The cost: the file-only
   fields are visible only while the last report is a `cost-state`
   (after a daemon start or a query's end), and disappear at the next
   result. Nothing reads them today.
2. **The model facts are merged, and live on `AgentState`.** A result's
   per-model `contextWindow`, `maxOutputTokens`, `canonicalModel`,
   `provider` and `costBasis` describe the model, not the session's
   running totals, so keeping an earlier report of them is not stale.
   They are kept by model id across sessions, so a `/clear` does not
   lose the context window. The alternative is to keep them inside
   `sessionTotals`, where a `cost-state` report or a `/clear` would drop
   them.
3. **The context window is still a guess before the first result.** A
   `cost-state` entry has no `contextWindow`, so a daemon started on an
   existing session shows the footer's percentage from the `[1m]` guess
   until a turn ends. I see no earlier source.
4. **Which key names the agent's model.** A result's `modelUsage` is
   keyed by the CLI's model setting (local `cost-state` entries have
   `claude-opus-5-5[1m]` keys), which is what the init frame's `model`
   reports and `AgentState.model` holds. Assistant messages carry the
   API's id without the suffix. A reader of `modelFacts` would look up
   `state.model` (the footer no longer does). Not yet checked on a live `[1m]` query: if the keys
   differ there, the lookup misses and the guess is used. The SDK test
   can pin the equality for a plain model for free; a `[1m]` run would
   be live.
5. **A zero total after a killed CLI's ledger is lost** cannot be told
   from a crash result, so both are skipped. Any non-zero lower total
   still replaces the known one.
6. **`costUsd` beside `costUSD`** became `totalCostUsd` beside the SDK's
   per-model `costUSD`.
