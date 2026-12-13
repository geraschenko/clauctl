# Cache timer in the footer

The last item of the status-bar follow-up, which this work retires.
Derisk:
`docs/derisk/cache-lifetime/FINDINGS.md`. Type design:
`cache-timer-sketch.md`.

# SPEC

## Problem

A prompt sent after the prompt cache has expired pays for the whole
context again. The footer shows whether the last request hit the cache,
but not how long a prompt sent now would still hit it.

The footer shows how long the query session's prompt cache is expected
to stay alive, as whole minutes after the cache shares:

```
⏸ manual   context 65k • cache 98%|96% 43min • $200.78 • claude-fable-5-2 • medium
```

The state holds the estimate as a time, not a duration. It is the
timestamp of the last assistant entry that wrote to the cache, plus the
lifetime that entry's usage names (5 minutes or 1 hour). It is an
estimate: the derisk found requests that missed inside the lifetime and
a few that hit after it, so nothing is reported when a request
contradicts it.

## Success criteria

1. **Estimate in the state.** After an assistant entry of the tracked
   file whose usage wrote cache tokens, `SessionState` holds the cache
   expiry estimate: the entry's timestamp plus 1 hour when the usage
   wrote 1-hour tokens, plus 5 minutes when it wrote 5-minute tokens.
2. **Entries only.** The estimate comes from session entries. Frames do
   not change it.
3. **No write, no update.** An assistant entry whose usage wrote no
   cache tokens leaves the estimate as it was.
4. **Footer.** With an estimate between 43 and 44 minutes ahead, the
   cache part reads `cache 98%|96% 43min`. In the last minute it reads
   `0min`, and after the estimate `expired`. With no estimate the cache
   part is as before.
5. **Steady width in the usual case.** When a request is answered in
   the middle of a conversation, the time goes from a value such as
   `42min` to `59min`: the line's width does not change.
6. **Updates each minute.** The TUI redraws the footer when the minutes
   left change, without any event arriving.
7. **Survives a restart.** After the daemon restarts and rescans the
   session file, the estimate is the one the file's entries give.
8. **Pinned.** A free shim test in `tests/sdk/` pins the entry shape the
   estimate reads (`timestamp`, `message.usage.cache_creation`), and the
   reader names the test.

## Examples

| Last cache-writing entry | Its usage wrote | Now      | Cache part               |
| ------------------------ | --------------- | -------- | ------------------------ |
| 12:00:00                 | 1-hour tokens   | 12:00:20 | `cache 98%\|96% 59min`   |
| 12:00:00                 | 1-hour tokens   | 12:16:30 | `cache 98%\|96% 43min`   |
| 12:00:00                 | 1-hour tokens   | 12:59:30 | `cache 98%\|96% 0min`    |
| 12:00:00                 | 1-hour tokens   | 13:00:00 | `cache 98%\|96% expired` |
| 12:00:00                 | 5-minute tokens | 12:01:10 | `cache 98%\|96% 3min`    |
| none yet                 |                 |          | `cache 98%\|96%`         |

## Type Design

`cache-timer-sketch.md` is the type design: every new or changed type
and signature, at its call sites. What the code there does not show:

- **Calls:** `foldSessionEntry` calls `entryCacheExpiryEstimateMs`. The
  footer reads `querySession(state)?.cacheExpiryEstimateMs` and calls
  its own `cacheTimeLeft`. `InteractiveMode` reads the same field and
  calls `msUntilCacheTimeChanges`. There is no selector, so
  `cacheExpiryEstimateMs` always names the number.
- **Rules:**
  - The estimate of an entry replaces the session's, in file order,
    whether or not the file is settled. Unlike usage, model and totals,
    no frame carries this evidence, so there is no query side to lead.
  - `rescanSession` keeps the estimate, as it keeps the usage, model and
    totals.
  - The time appears only inside the cache part, which needs a last
    usage with input tokens.

## Data Flow

Live:

1. The CLI appends an assistant entry to the session file. The session
   tracker emits it as a `sessionEntry` event, entry whole.
2. `foldSessionEntry` (daemon and every subscriber) calls
   `entryCacheExpiryEstimateMs(event.entry)`. A number goes into the
   tracked file's `SessionState.cacheExpiryEstimateMs`; undefined
   changes nothing.
3. The TUI gives the folded state to the footer and reschedules its
   cache-time timer for the next moment the minutes change.
4. On render the footer reads the query session's estimate and its
   clock, and writes `cacheTimeLeft` after the cache shares.
5. When the timer fires, the TUI requests a render and schedules the
   next one. After `expired` no timer is scheduled.

Attach and restart: the subscriber's snapshot carries the estimate in
`SessionState`. A restarted daemon folds the file's entries in order
during its scan, so the last cache-writing entry's estimate stands.

## Cost

One timer per TUI, firing once a minute while a cache is alive. One
number per session in the state.

## Edge cases and non-goals

- **A request that wrote to both lifetimes** (not seen in 520,000
  entries): the shorter lifetime counts.
- **Sidechain entries, synthetic assistants and entries without a
  parsable timestamp** give no estimate.
- **`/clear`:** the new session has no estimate until its first
  cache-writing entry.
- **A rewind** keeps the estimate of the last request made, whatever
  branch it was on (sketch, friction 1).
- **A compaction or a model change** leaves the old estimate until the
  next cache-writing entry (sketch, friction 2).
- **Single-digit minutes and `expired`** change the line's width; no
  padding.
- **Non-goal: reporting a contradiction.** A miss before the estimate or
  a hit after it raises no anomaly and no notice (Anton, 2026-12-12:
  the serving side does not treat the lifetime as a tight contract, so
  neither do we).
- **Non-goal: the frame's `timestamp`.** The estimate moves when the
  entry arrives, a moment after the frame.
- **Non-goal: hiding the time** while expiry is far off. Anton wants to
  try it always shown.

# IMPLEMENTATION IDEAS

- **Dropped: a `cache-misprediction` tracker anomaly** with a bundle of
  entry timestamps. The derisk showed 0.4% of requests miss inside the
  lifetime for causes we did not trace, so it would fire a few times in
  a long session and is not a tracker fault.
- **Dropped: daemon-stamped events** as the time source. A protocol
  change with wide reach; the entry's own timestamp also survives a
  restart.
- **Dropped: the time from `sessionEntry.lastAssistant`** (the last
  assistant of the context). Sketch, friction 1.
- **Checked:** the CLI copies the shim's `usage.cache_creation` into
  the entry (`tests/sdk/cache-expiry.test.ts` passes).
- `timestampMs` in `src/core/session/record-time.ts` already parses an
  entry's timestamp.
- `docs/follow-ups/status-bar.md` is deleted: this was its last item.
  Its note on what the state carries beyond dollars is covered by the
  glossary and `session-totals.md`.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Task 1: Shim `ReplyMetadata.cacheCreation` (one `replyUsage`
      builds the usage of streamed and whole replies) and
      `tests/sdk/cache-expiry.test.ts` (free): an assistant entry has a
      parsable `timestamp` and the `cache_creation` the shim sent. The
      first run failed on the resume turn closer, a synthetic assistant
      with an all-zero usage; the test skips synthetic assistants.
- [x] Task 2: `entryCacheExpiryEstimateMs`
      (`src/core/session/cache-expiry.ts`) with its test.
- [x] Task 3: `SessionState.cacheExpiryEstimateMs`, the fold and the
      rescan, with fold tests
      (`src/core/agent-state/cache-expiry.test.ts`).
- [x] Task 4: Footer (`cacheTimeLeft`, `msUntilCacheTimeChanges`, the
      clock) with tests.
- [x] Task 5: The timer in `InteractiveMode`, with
      `interactive-mode.cache-time.test.ts` on node:test's mock timers.
- [x] Task 6: Docs: glossary entry "Cache expiry estimate";
      `docs/follow-ups/status-bar.md` deleted and its references
      repointed. `AGENTS.md` gained a "Shell" section at Anton's request
      (no `cd` into the repo before a command).
- [x] Critical review (spec skill's review.md), by a fresh sub-agent.
      It found no logic error. Fixed:
  - The SDK test skipped synthetic assistants, so nothing pinned that
    they give no estimate. It now asserts that for the resume turn
    closer.
  - The fold test's "a frame does not" used a frame with no timestamp
    or usage. The frame now carries both.
  - No test had the time after the session share. `footer.test.ts` now
    checks `cache 98%|75% 43min`.
  - The timer is `unref`ed, so it cannot hold the process if the TUI
    fails to start.
  - Names in the tests (`written`, `readOnly`, `wroteOneHour`, a
    `replyEntries` that returned more than entries, duplicates of
    `assistantEntry` and `assistantEntryEvent`); `remainingMs` →
    `msLeft`.
  - Prose: six comments reworded; one over-long line.

  Stands:
  - `cacheTimeLeft` returns display text and `nowMs` names a function:
    both are the approved sketch's names.
  - Criteria 5 and 7 have no test of their own. 5 follows from the
    format (`59min` after any answered request). 7 follows from the
    fold taking entries in file order, which the fold test covers.
  - The reviewer's note that the 5-minute field is pinned only by its
    presence with value 0: the shim sends what the test asks, so a
    second run with 5-minute tokens would pin the shim, not the CLI.

## Tensions

- **The selector is `getCacheExpiryEstimateMs`.** The sketch named it
  like the field, which Anton's review rejected; the agent then removed
  it, which went too far. The selector keeps callers from knowing that
  the state holds several sessions. `get` was chosen over dropping `Ms`
  because the unit is what a caller needs. The two other selectors that
  only project a field of the query session were renamed with it:
  `getLastUsage`, `getSessionTotals`.
- **Protocol version 7.** `AgentState` gained `sessionTotals` and
  `cacheExpiryEstimateMs` since version 6, so an old client and a new
  daemon must refuse each other.
- **A synthetic assistant gives no estimate only because its usage is
  all zero.** `entryCacheExpiryEstimateMs` does not test for
  `<synthetic>`; the "wrote nothing" rule covers it.
- **A rescan walks the estimate back through old entries.**
  `rescanSession` keeps the estimate, but the refold then replaces it
  with each old cache-writing entry's in turn, ending at the newest. A
  render in the middle of a rescan could show `expired` for a moment.
  `lastUsage` has the same transient. Not fixed: needs Anton's call
  (keep the later of the two estimates during a rescan, or accept).
- **An entry with `cache_creation_input_tokens` but no `cache_creation`
  split** (an older CLI, or another API provider) gives no estimate, so
  the footer shows no cache time. Not handled: no lifetime is named.
- **`msUntilCacheTimeChanges` is exported from the footer for
  `InteractiveMode`,** so the rule for when the reading changes sits
  beside `cacheTimeLeft`. The mode's timer test goes through the real
  footer.

# ATTENTION LOG

1. **Decision.** Time source: entry timestamps only, and the fold stays
   a pure function of the events. Raised by the agent as the linchpin
   question before the spec.
2. **Understanding.** "I'm a little surprised that frames carry no
   timestamp." The agent had searched only clauctl's protocol types.
   The SDK types give assistant frames an optional `timestamp`. Fix:
   check `node_modules` types before a claim about what the SDK carries
   (already a global rule: "Check `node_modules` for external API
   types"). Recorded in the derisk findings.
3. **Decision.** Store the expiry as a time; a request that wrote
   nothing does not update it; ignore request start versus response
   end.
4. **Decision.** Show the time always, in whole minutes, as
   `cache 98%|96% 43min`; `0min` and `expired` at the edges. The usual
   update keeps the width (`42min` → `59min`).
5. **Decision.** The misprediction anomaly was proposed by Anton, then
   withdrawn after he saw the distribution: misses inside the lifetime
   and hits outside it both occur. The data changed the decision; the
   agent showed it only when asked ("I want to see the distribution of
   times too"). Fix: a derisk report shows its data table with the
   first summary, not only the conclusions.
6. **Decision.** The findings and the script go in
   `docs/derisk/cache-lifetime/`.
7. **Catch.** `cacheExpiryEstimateMs` was both a field and a selector
   function, so call sites needed a second name for the value (`TDC` on
   the sketch). Fix: no selector; callers read the field through
   `querySession`. The existing selectors `lastUsage` and
   `sessionTotals` have the same collision (`usage`, `totals` locals in
   the footer). What would catch it: the planned globally-unique
   function-name check could also reject a function named like a field
   (since audited; `docs/follow-ups/test-fixture-duplicates.md` keeps
   the question).
   Resolved: the three selectors that project a field of the query
   session take a `get` prefix.
8. **Decision.** Frictions 1–4 and the five report items accepted as
   proposed (estimate by file order, not gated on settled, stale after a
   compaction, no padding, shorter lifetime when both).
9. **Catch.** "You don't need to cd into the cwd before every command."
   The agent prefixed every command with `cd <worktree>` after the
   compaction summary named the path. Fix landed in the global
   instructions, "Git".
10. **Catch.** Review of c1c17a17: the selector was wanted under another
    name, not removed; the protocol version needed a bump; two comments
    in `fold-session-entry.ts` did not read on the first pass (one
    opened with "Not gated", before saying what). The agent read "this
    name is icky" as "remove the selector" without asking. No check was
    added for the version: Anton judged one too noisy, and the version
    only has to be right by the next release.
