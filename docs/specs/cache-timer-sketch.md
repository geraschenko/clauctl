# Usage sketch: cache timer

The type design for `cache-timer.md`, shown at the call sites it
changes. Design docs: none governs this change. It adds no resource with
several clients (actor pattern). The component pattern does not govern
`src/tui`, which mirrors pi's class components (`src/tui/AGENTS.md`);
the footer keeps rendering from the folded `AgentState`.

## Types

```ts
// src/core/session/cache-expiry.ts (new)
/** When the prompt cache is expected to expire after the request an
 *  assistant entry records, in epoch ms: the entry's `timestamp` plus
 *  the lifetime of the cache entries its usage says it wrote
 *  (`usage.cache_creation`: 5 minutes or 1 hour; the shorter when it
 *  wrote both). Undefined for any other entry, a sidechain entry, an
 *  entry with no parsable timestamp, and a request that wrote nothing
 *  to the cache. Entry shape pinned by tests/sdk/cache-expiry.test.ts. */
export function entryCacheExpiryEstimateMs(
  entry: SessionEntry,
): number | undefined;
```

```ts
// tests/sdk/answering-shim.ts: so a free test can make the CLI record
// a cache write.
interface ReplyMetadata {
  inputTokens?: number;
  /** `usage.cache_creation` and its sum as
   *  `usage.cache_creation_input_tokens`; absent from the usage when
   *  absent here. */
  cacheCreation?: {
    ephemeral5mInputTokens: number;
    ephemeral1hInputTokens: number;
  };
}
```

```ts
// src/core/protocol/session-state.ts
export interface SessionState {
  // … existing fields …
  /** When the session's prompt cache is expected to expire, in epoch
   *  ms: `entryCacheExpiryEstimateMs` of the last entry of the file
   *  that gave one. An estimate, not a promise
   *  (docs/derisk/cache-lifetime/FINDINGS.md). Absent until such an
   *  entry arrives. */
  readonly cacheExpiryEstimateMs?: number;
}
```

```ts
// src/tui/components/footer.ts
export class FooterComponent implements Component {
  /** `nowMs` is the clock the cache time is measured against. */
  constructor(
    dataProvider: ReadonlyFooterDataProvider | undefined,
    nowMs: () => number,
  );
}

/** What the footer shows for a cache expected to expire at
 *  `cacheExpiryEstimateMs`: whole minutes left, rounded down (`43min`,
 *  `0min` in the last minute), or `expired`. */
function cacheTimeLeft(cacheExpiryEstimateMs: number, nowMs: number): string;

/** Ms from `nowMs` until `cacheTimeLeft` next reads differently;
 *  undefined once it reads `expired`. */
export function msUntilCacheTimeChanges(
  cacheExpiryEstimateMs: number,
  nowMs: number,
): number | undefined;
```

## Call sites

```ts
// src/core/agent-state/fold-session-entry.ts, foldSessionEntry, beside
// the cost-state block. Not gated on the settled rule: no frame carries
// a time the fold reads, so the query side has nothing to lead with.
const cacheExpiryEstimateMs = entryCacheExpiryEstimateMs(event.entry);
if (cacheExpiryEstimateMs !== undefined) {
  session = { ...session, cacheExpiryEstimateMs };
}
```

```ts
// src/core/agent-state/observe-event/rescan-session.ts: kept with the
// usage, model and totals evidence.
...(trackedSession.cacheExpiryEstimateMs !== undefined && {
  cacheExpiryEstimateMs: trackedSession.cacheExpiryEstimateMs,
}),
```

```ts
// src/tui/components/footer.ts, statusLine, inside the cache part:
//   context 65k • cache 98%|96% 43min • $200.78 • claude-fable-5-2 • medium
const cacheExpiryEstimateMs = getCacheExpiryEstimateMs(this.state);
const cacheTime =
  cacheExpiryEstimateMs === undefined
    ? ""
    : ` ${cacheTimeLeft(cacheExpiryEstimateMs, this.nowMs())}`;
```

```ts
// src/tui/interactive-mode/interactive-mode.ts
this.footer = new FooterComponent(this.footerData, Date.now);

/** One timer aimed at the moment the footer's cache time next changes;
 *  rescheduled after every state change and every firing, cleared in
 *  `dispose`. A wait on the clock itself: the displayed value is a
 *  function of the time. */
private cacheTimeTimer: NodeJS.Timeout | undefined;
private scheduleCacheTimeRender(): void {
  clearTimeout(this.cacheTimeTimer);
  const cacheExpiryEstimateMs = getCacheExpiryEstimateMs(
    this.agentState,
  );
  if (cacheExpiryEstimateMs === undefined) return;
  const delayMs = msUntilCacheTimeChanges(cacheExpiryEstimateMs, Date.now());
  if (delayMs === undefined) return;
  this.cacheTimeTimer = setTimeout(() => {
    this.ui.requestRender();
    this.scheduleCacheTimeRender();
  }, delayMs).unref();
}
```

## Friction

Anton accepted all four as they stand (review of 2026-12-12).

1. **The estimate follows file order, not the context.** The fold takes
   the estimate of the event's own entry, whatever branch it is on.
   After a rewind the footer still shows the time of the last request
   made, which is right for the shared prefix and says nothing about a
   branch last used long ago. The alternative is to carry the time on
   `sessionEntry.lastAssistant` (the last assistant of the context),
   which costs a per-assistant record in the daemon's tree builder and
   is wrong the other way: a rewind would show the old request's
   expiry although a later request refreshed the shared prefix.
2. **A stale estimate after a compaction or a model change.** The
   prefix is new, so the next request will miss, but the footer keeps
   counting down the old estimate until that request's entry arrives.
   Clearing the estimate there is possible; it adds two rules for a
   display that is already only an estimate.
3. **The timer lives in `InteractiveMode`, the clock in the footer.**
   The footer gets `nowMs` so its tests control time; the mode calls
   `Date.now()` itself to aim the timer. Both read the same clock in
   production. Passing one clock to both would add a constructor
   parameter to `InteractiveMode` for the sake of a timer test.
4. **Width.** `59min` → `9min` shortens the line by one column at the
   ten-minute mark, and `expired` lengthens it. Padding minutes to two
   digits would hold the width; the sketch does not pad.
