# Spec: session totals in `SessionState` and the footer

Started 2026-12-11. Derisk: `docs/derisk/session-totals/FINDINGS.md`.

## SPEC

Problem statement, success criteria and type design approved by Anton on
2026-12-11.

### Problem statement

The TUI footer shows what the current session has cost so far, in
dollars, as the CLI itself estimates it. The figure survives a daemon
restart, a rewind and a resume. `SessionState` carries the full
breakdown the CLI reports (per model: tokens in, out, cache read and
write, and cost), so a later change can show more than the dollar
amount. While a `cost-state` entry is the last report, it also carries
what only that entry records (durations, lines added and removed).
clauctl keeps no price table.

### Success criteria

1. **Live total.** After each turn's result, the footer's figure equals
   that result frame's `total_cost_usd`. One exception: a result that
   reports 0 does not replace a known total, because a crash result
   reports zeroes. It counts when the session has no total yet, as
   after `/clear`.
2. **Total before the first turn.** A daemon started on a session whose
   file has a `cost-state` entry shows that entry's total before any
   turn runs.
3. **Per session.** The total and the per-model breakdown are in
   `SessionState`. The footer shows the query session's total. After
   `/clear` the figure is the new session's.
4. **No figure when unknown.** A session with no result yet and no
   `cost-state` entry (a new session, or a file written by a CLI before
   2.1.195) shows no cost.
5. **Only what the CLI reports.** The figure is the last one the result
   frames and the session entries gave. After a CLI that was killed, the
   spend since its last `cost-state` stays missing; clauctl neither
   estimates it nor marks the figure.
6. **Pinned.** Each CLI behaviour the fold relies on is pinned by a free
   shim test in `tests/sdk/`, made from the derisk probes, and the fold
   names the test.
7. **Model facts from the CLI.** `AgentState.modelFacts` holds what
   result frames reported for each model, its context window among
   them. The footer does not read them: it shows the context's token
   count without a percentage, because the share of the window says
   little without the user's autocompact threshold, which clauctl does
   not know.
8. **Session cache share.** After the last request's cache share the
   footer shows the session's, as `cache 99%|92%`: cache-read input
   tokens over all input tokens (plain, cache-read and cache-creation),
   summed over the models in the session totals. It is absent while the
   totals are unknown or count no input. Only the last request's share
   is coloured as a miss.

### Examples

The footer's status line, with the new part after the cache part:

```
⏸ manual   context 86k • cache 97%|92% • $12.48 • claude-opus-4-8 • high
```

<!-- dprint-ignore -->
| Situation | Cost part |
| --- | --- |
| New session, before its first result | absent |
| A turn's result reports `total_cost_usd: 12.4812` | `$12.48` |
| Daemon started on a session whose last `cost-state` has `totalCostUSD: 168.62`, no turn yet | `$168.62` |
| That session's first result reports 168.71 | `$168.71` |
| A result reports 0 while the session's total is 12.48 | `$12.48` |
| The result of a `/clear` turn (new session, total 0) | `$0.00` |
| Session file from a CLI before 2.1.195, no turn yet | absent |
| A result reports 0.004 | `$0.00` |

### Type design

`session-totals-sketch.md` is the type design: every new or changed type
and signature, at its call sites. What the code there does not show:

- **Rename:** `withModelAndUsage` becomes `withFrameEvidence`
  (`src/core/agent-state/frame-evidence.ts`).
- **Removal:** the footer's private `contextWindow(model)` goes with
  the context percentage.
- **Calls:** `foldSdkFrame` calls `withFrameEvidence`, which calls
  `resultReport`. `foldSessionEntry` calls
  `costStateSessionTotals`. The footer calls the selector
  `sessionTotals`, its own `sessionCacheShare(totals)`, and `formatUsd`.
- **Rules:**
  - A result frame's totals replace the session's, except a zero total
    over a known one.
  - A `cost-state` entry's totals replace the session's only when the
    file is settled (`sessionSettled`), and then always: the file is
    authoritative once it has caught up, as for `lastUsage`.
  - Each report replaces `sessionTotals` whole. Nothing is merged
    between a result and a `cost-state` entry.
  - `modelFacts` is merged by model id from every result frame and is
    never cleared.

### Data flow

Live turn:

1. The CLI ends a turn and the SDK yields a result frame. The daemon
   publishes it as an `sdkFrame` event.
2. `foldSdkFrame` hands the event to `withFrameEvidence`. For a result
   frame of the announced query session, it stores
   `resultReport(frame).sessionTotals` in that session's `SessionState`
   and merges its `modelFacts` into `AgentState.modelFacts`.
3. The TUI folds the same event and gives the state to the footer, which
   reads `sessionTotals(state)`.

Daemon start on an existing session:

1. The session tracker reads the file and emits a `sessionEntry` event
   for every entry, `cost-state` entries included (they have no uuid).
2. `foldSessionEntry` calls `costStateSessionTotals(event.entry)`. The
   file is settled, so each `cost-state` replaces the session's totals;
   the last one in the file remains.
3. A subscriber gets the totals in its seed.

Query end (close, rewind, shutdown) and compaction:

1. The CLI appends a `cost-state` entry. The tracker emits it.
2. If the file is settled, the entry replaces the result's totals with
   the same figures plus the file-only fields. If the query stream is
   still ahead (a compaction mid-turn), the entry counts only when its
   total is higher than the known one ("Edge cases").

`/clear`:

1. The CLI appends a `cost-state` to the old file and announces the new
   session with an init frame. The `/clear` turn's result names the new
   session with a total of 0 and an empty `modelUsage`.
2. The new session has no totals, so the zero counts: the footer shows
   `$0.00`. The old session's `SessionState`, with its totals, is
   dropped when the follower moves to the new file (`withTrackedFile`);
   the old file's `cost-state` keeps them.
   `modelFacts` is unchanged, so the context window stays known.

### Edge cases

- **A `cost-state` entry missing a field** (a future CLI's shape):
  `costStateSessionTotals` returns undefined and the totals stay as they
  were. The SDK test fails first, on the next SDK bump.
- **A `cost-state` older than a result already folded** cannot replace
  it. A result is a node of the stream merge: it resolves once the file
  has delivered the twin of every frame before it on the query stream
  (`docs/stream-merging.md`). A result that follows a `cost-state` in
  the merge order therefore pends behind a frame whose entry the file
  still owes, and while anything owed pends the session is unsettled.
  Then the next rule applies. The exception is a rescan, which replays
  the file from the start (Tensions).
- **A `cost-state` on an unsettled file** counts only when its total is
  higher than the known one, or none is known. A result after it in the
  merge order may already be folded, and the entry must not replace
  that. A session's total only grows along the merge order, so a higher
  saved total is newer than the known result, and an older one is never
  higher. Without this, an entry skipped while unsettled was lost when
  no result followed it (the CLI died in that turn, or its entries
  never reached the file). Anton chose this over holding the skipped
  entry until the session settles, which needs a new `SessionState`
  field.
- **A result for a session that is not the announced query session:**
  ignored, as for `lastUsage` (`announcedSession`).
- **The session totals count no input** (an empty `modelTotals`, or all
  zero): the footer shows the last request's cache share alone.
- **A killed CLI:** the next query's first result reports a lower total
  than the one in the state; it replaces it unless it is 0.
- **A `cost-state` entry read late.** The two streams are not ordered
  against each other. If the tracker reads a `cost-state` saved around
  a compaction only after that turn's result, and the file is settled
  by then, the entry's older total replaces the result's until the next
  report. Accepted: the file is authoritative once settled.
- **Entries scanned while a first prompt is already running.** The file
  is not settled, so the scanned `cost-state` entries are skipped and
  the cost part is absent until the turn's result, which includes the
  saved total.
- **A fork:** its first result already includes the parent's total;
  nothing special is done.

### Non-goals

- Tokens or a per-model split in the footer. The footer shows dollars
  only; the layout can change later if that is too coarse.
- A figure that moves during a turn. It changes when a result arrives.
  Moving it sooner would need a price table.
- A session-wide cache hit rate. The footer keeps the last request's
  cache share: it shows which request missed, and it fits the planned
  cache-time indicator (`docs/specs/cache-timer.md`).
- A total across sessions. A fork's total includes its parent's, so
  session totals do not add up.
- A reader for the file-only fields or for `modelFacts` other than the
  context window. They are carried, not shown.

## IMPLEMENTATION IDEAS

What the derisk found (details and probes in
`docs/derisk/session-totals/`):

- A result frame's `total_cost_usd` and `modelUsage` are the session's
  running totals. A resumed, rewound or forked query continues from the
  session file's last `cost-state` entry.
- The CLI writes a `cost-state` entry when a query ends, on a
  conversation switch (`/clear`, fork) and around a compaction, not
  after each turn.
- The total is per session file. `/clear` saves the old session's total
  and starts the new one at 0; the `/clear` turn's own result names the
  new session and reports 0.
- Sub-agent requests are in the main session's total. Sub-agent files
  have no `cost-state`.
- The permission classifier runs server-side inside the main request. It
  is not a request of its own, and a live run showed that it adds no
  tokens, model or cost to the CLI's figure.
- The session tracker already emits a `sessionEntry` event for an entry
  without a uuid, so the fold can read `cost-state` entries with no
  reader change.
- `SessionState.lastUsage` is the precedent for per-session evidence
  folded from both streams (`src/core/agent-state/fold-session-entry.ts`,
  `fold-sdk-frame.ts`).

Approaches dropped:

- **Dead reckoning between `cost-state` entries** (resetting at each
  entry and adding result-frame differences). Not needed: result totals
  already include what the file saved.
- **A price table, as pi has** (`calculateCost` prices each response and
  stores it per message). It would need a keeper and would still differ
  from the CLI's figure.
- **Marking an undercount after a killed CLI.** Anton: show what the SDK
  and the session entries give.

## WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Task 1: Types. `src/core/protocol/session-totals.ts`,
      `SessionState.sessionTotals`, `AgentState.modelFacts` (initial
      state `{}`), barrel exports, the glossary's **session totals** and
      **model facts**.
- [x] Task 2: `tests/sdk/session-totals.test.ts` from the shim probes
      (free; 7 tests pass). It pins the running total, when `cost-state`
      is written, `/clear`, fork, rewind, sub-agent, the per-model
      fields of both sources, and that a result keys its model as the
      init frame names it (plain model only).
- [x] Task 3: `costStateSessionTotals`
      (`src/core/session/cost-state.ts`) with `cost-state.test.ts`.
- [x] Task 4: The fold. `withFrameEvidence` and `foldSessionEntry`, with
      `src/core/agent-state/session-totals.test.ts` (a new file:
      `agent-state.test.ts` is already over 1000 lines). The
      `uuidlessEntryEvent` fixture now takes the entry.
- [x] Task 5: Selectors `sessionTotals` and `contextWindowSize`, `formatUsd`,
      and the footer, with tests.
- [x] Task 6: Docs. `docs/follow-ups/status-bar.md` (deleted later by
      `cache-timer.md`) now holds only the
      cache-time item and a note on what the state carries beyond
      dollars. No top-level doc describes `SessionState` evidence.
- [x] Task 7: Run a real daemon once and check the TUI footer. Done by
      Anton on 2026-12-12 with the installed build.
- [x] Critical review (spec skill's review.md), by a fresh sub-agent.
      Fixed:
  - A same-file rescan dropped the totals: `rescanSession` now keeps
    them with `lastUsage` and `model` (test added).
  - The spec said the old session keeps its totals after `/clear`; the
    follower's move drops that `SessionState`. Data flow corrected.
  - The `satisfies` in `cost-state.ts` checked nothing. Removed; the SDK
    test now asserts the reader keeps every per-model field of a live
    entry.
  - The result's `modelUsage` was iterated twice, with casts. One
    function, `resultReport`, now splits each model's usage by
    destructuring, in one pass and without a cast.
  - Fold tests added: `/clear` as a session switch, a second model's
    facts, the rescan. Test names `resultFrame` and `cleared` renamed.
  - Prose: the glossary entry, the `SessionTotals`, `contextWindow` and
    `MODEL_TOTALS_FIELDS` docs, the sketch's test list.

  Stands:
  - Result fixtures default to a zero total, so fixture states hold a
    zero `sessionTotals` after a result. That is what a real result
    does.
  - Criterion 2 has no footer test of its own: the footer reads
    `totalCostUsd` whatever the source, and the fold test covers the
    `cost-state` source.

- [x] Anton's review of 2026-12-12 (commit 33f50953). The `cost-state`
      reader and its types moved to `src/core/session/cost-state.ts`.
      It uses the shared `isRecord` of `src/core/generated/util.ts`.
      `startTimeMs`; `contextWindowSize` (Anton's rename); the SDK test
      follows the file and no longer polls; the `modelTotals` and
      `modelFacts` comments rewritten. The `cost-state` fields are
      pinned: the SDK test reads a live entry with
      `costStateSessionTotals`, which returns undefined if any field is
      missing or mistyped. All `TDC:` comments removed.

- [x] Anton's second review of 2026-12-12 (commit 5a2d7d66).
      `src/core/protocol/session-totals.ts` held two things, so
      `ModelFacts` and `MODEL_FACTS_FIELDS` moved to `model-facts.ts`
      beside it. The zero guard is back to results only. The stale
      `TDC:` in `src/core/options.ts` is done: `parsed` → `config`,
      `wrapped` inlined, `parsed` → `number`, `resolved` → `settings`,
      `current` → `systemPrompt`. The spec skill's `implement.md` now
      makes an obviously better name a decision, not a linchpin.
      `docs/follow-ups/prose-audit.md` gained the two new patterns.
- [x] Anton's third review of 2026-12-12 (commit 7b5316e4). His `TDC:`
      asked whether a settled `cost-state` clobbers an unresolved
      result's totals. It does not; the argument is under "Edge cases"
      and at the line. No code change. `parsePositiveNumber` takes
      `text` and names the number `value`.
      `docs/follow-ups/duplicate-function-names.md` added (since audited;
      what remains is in `test-fixture-duplicates.md`).

- [x] Anton's fourth review of 2026-12-12. The agent had written "a
      result is never unresolved". That was wrong: a result pends until
      its predecessors on the query stream have their twins. The edge
      case and the comment now say so. `evidenceless` →
      `sessionWithoutUsageAndModel`.
- [x] Anton's fifth review of 2026-12-12. While unsettled, a
      `cost-state` with a higher total than the known one now counts
      (`foldSessionEntry`, test extended). So that the next agent meets
      the stream merge: a "Stream merge" section in `AGENTS.md`, and a
      sentence each at `expectsSessionTwin` and `sessionSettled` saying
      that a node without a twin still pends behind its predecessors.

## Implementation-Time Decisions

- **The classifier probe is not a test.** It showed that nothing is
  broken out, and no code relies on that.
- **The sub-agent test reads only the turn's first result.** The second
  result the probe saw after the input closed is still unexplained
  (FINDINGS.md, "Still open").

- [x] Anton's footer change of 2026-12-12, after his real-daemon test.
      The status line reads
      `context 184k • cache 99%|92% • $199.01 • fable • medium`: no
      context percentage, and the session's cache share after the last
      request's (criteria 7 and 8). The selector `contextWindowSize` and
      its test are removed, since nothing reads it; `modelFacts` stays
      in the state.

## Tensions

Each is resolved; Anton's answers are from his review of 2026-12-12.

- **`MODEL_FACTS_FIELDS` was added** beside `MODEL_TOTALS_FIELDS`
  (forced). It defines `ModelFacts`, and the SDK test needs it to assert
  that the two lists cover every per-model field of a result.
- **Where the `cost-state` reader lives.** It first sat in
  `src/core/agent-state/`, because the session directory may not import
  the protocol directory and the function returned a protocol type. The
  rule is right: `core/protocol` imports `core/session` (`SessionEntry`
  in `agent-event.ts`), so the reverse import is a cycle. The session
  directory reads and parses session files and knows nothing of the
  wire; the protocol directory defines the wire and state types on top
  of it. The misplaced thing was the type. `CostStateSessionTotals`,
  `ModelTotals` and `MODEL_TOTALS_FIELDS` now live with the reader in
  `src/core/session/cost-state.ts`, and the protocol barrel re-exports
  the types. `ResultSessionTotals` states the two shared fields itself;
  the shared base interface `ReportedSessionTotals` is gone.
- **An SDK field unknown to both lists lands in the totals.**
  `resultReport` takes the five facts out of a model's usage and keeps
  the rest as its totals, so the fold needs no cast. A field a later SDK
  adds would ride along in `modelTotals` until the SDK test, which fails
  on it, is run.
- **A rescan can bring back an older total.** After a follower failure
  the tracked file is read again, and its old `cost-state` entries are
  replayed. If the session is settled then, the last saved total
  replaces a newer result's until the next result. Anton: leave it. A
  follower failure is treated like a switch of session file, so the
  results before it belong to the "previous file".
- **`startTime` became `startTimeMs`,** parallel to the durations
  (Anton). The implementing agent had left it because the sketch said
  `startTime`; see ATTENTION LOG 16.
- **The zero guard is for results only.** A `cost-state` that saves 0
  replaces a known total. Anton: the SDK docs name spurious zeroes only
  for the result stream, and a `cost-state` is written on a clean close.
  The CLI's builder also saves nothing unless the cost ledger belongs to
  the session (FINDINGS.md). The agent first read "I agree with this
  rule" as a request to extend the guard, and built that; reverted.
- **The next query may start before the old CLI has saved.** Anton: it
  does not matter. The resolution logic and the stream merge exist to
  tolerate the query stream and the session file being out of step.
- **The SDK test awaits the `cost-state` write with `followLines`**
  (the `line-follower` package) on the last result's session file. It
  first polled every 100 ms; Anton pointed at the follower.
- **(Moot: the selector is removed with the context percentage.)
  `contextWindowSize` read `AgentState.model`,** the predicted model
  for the next query, not the session's observed model. After a
  `set-model` it names a model no result has reported yet, so the guess
  returns until that model's first result. Anton: the status bar mixes
  facts about the next request, the last request and the session, and
  this behaviour is the correct one. He renamed the selector from
  `contextWindow`, which reads as the window's contents.
- **The zero rule is unpinned.** No test produces a crash result with
  zeroes; the rule rests on the SDK type docs. Anton: acceptable.

## ATTENTION LOG

1. **Decision.** Session files were assumed to hold no dollar cost, and
   a restart was assumed to lose the total. The derisk overturned both
   before any design. Comments: "It doesn't look like the session files
   have the dollar cost", "I expect that a daemon restart … loses total
   spend". Fix: none needed; the derisk skill's verify step caught it
   (recorded in the talk's `sightings.md`).
2. **Decision.** Where the totals live: `SessionState`, beside
   `lastUsage`. Anton raised it; the `/clear` and fork probes then
   confirmed the total is per session file. An agent could have raised
   it once `cost-state` was found to carry a `sessionId`.
3. **Decision.** Footer shows dollars only; `SessionState` carries the
   full breakdown. Raised as a question by the agent.
4. **Decision.** No compensation or marker for a killed CLI's lost
   spend. Raised as a question by the agent.
5. **Decision.** The per-request cache indicator stays; a session-wide
   rate is not wanted. Anton prefers seeing which request missed. This
   reverses the follow-up doc's "may replace" note, which the agent
   should update when the spec closes the follow-up.
6. **Understanding.** Whether classifier calls are billed separately.
   Anton remembered they are server-side once the shim probe showed no
   separate request. The SDK type docs' "billed permission-classifier
   calls" wording caused the question. A live probe settled it: nothing
   is broken out and nothing is added.
7. **Understanding.** A fork's total includes its parent's although the
   fork's file may hold only the entries in context. The total comes
   from the parent's `cost-state`, not from copied entries; now stated
   in FINDINGS.md.
8. **Decision.** A `cost-state` entry counts only once the file is
   settled and is then authoritative, "the same rule we use for all
   information coming from the session file". The agent raised it as a
   friction; Anton generalized the rule. Fix: none.
9. **Decision.** A zero total is an artifact and is skipped unless the
   session has no total. The agent had recommended taking every result
   as it comes; Anton's rule is better for the user. Fix: none.
10. **Catch.** The footer guesses the context window from a `[1m]`
    suffix although the result frame states it. Anton: "I didn't
    realize that we're guessing … that's bad." The agent had listed it
    as a follow-up, not as part of this work. What would have caught
    it: AGENTS.md's rule that every assumption about the CLI names its
    pinning test; `contextWindow` in `footer.ts` names none. Proposed
    fix: none beyond this spec's criterion 7; the rule exists and was
    not applied when the footer was written.
11. **Decision.** Keep the union of the two sources' data. Anton asked
    what goes wrong with merging; the sketch answers with variants per
    source and model facts merged by model id (friction 1 and 2).
12. **Catch.** `costUsd` did not say it was the sum over models
    (`TDC` on the sketch, and comment 4). Renamed `totalCostUsd`, the
    name both sources use. What would have caught it: the Names lens
    question "does the name match the source's name for the same
    thing?", added to the spec skill's `lenses.md` with Anton's approval.
13. **Catch.** `ModelTotals` claimed to be the fields both sources
    share with nothing enforcing it (`TDC` on the sketch). Now a
    `MODEL_TOTALS_FIELDS` constant whose keeper is the SDK test. Rule
    that applies: "Every assumption names its keeper"; the agent wrote
    the claim in a doc comment without one.
14. **Understanding.** Whether `SessionTotals` could be confused with
    another total (`TDC` on the sketch). Kept: with the file's durations
    and line counts in the type, "totals" names what it holds, and the
    glossary will define it.
15. **Catch.** `cost-state.ts` defined its own `isRecord` beside the
    shared one in `src/core/generated/util.ts` (`TDC`). The reviewer
    flagged it and the agent kept it, reading "generated" as "not for
    import". Rule that applies: "Upstream shared things". Why it did not
    fire: nothing prompts a search for a private three-line guard, and
    the shared file's path does not say "shared helpers". Proposed fix
    (not made): a presubmit check that fails when a function declared
    in `src` has the name of an export of the shared util file.
16. **Catch.** `startTime` stayed without its unit because the sketch
    said so (`TDC`: "feel empowered to change names … to make them
    obviously better"). Cause: the spec skill's `implement.md` makes
    every non-forced type change a linchpin. Proposed fix (not made): a
    rename that keeps the shape and meaning is a decision, made and
    reported.
17. **Catch.** Two comments were hard to read: `modelTotals` (three
    negations: "undefined when a field that is not optional … is not a
    number") and `modelFacts` (opened with a subordinate clause)
    (`TDC`s). Rule that applies: "Every sentence is understandable on
    the first reading". Both rewritten. Anton proposed a doc of what he
    finds hard to read; `docs/follow-ups/prose-audit.md` holds the
    patterns found so far.
18. **Understanding.** Why the session directory may not import the
    protocol directory (`TDC`). Answered under Tensions; the answer
    moved the reader to the session directory.
19. **Decision.** `contextWindow` → `contextWindowSize` (Anton's edit):
    the old name reads as the window's contents.
20. **Catch.** The agent built the opposite of "good catch. I agree
    with this rule": it extended the zero guard to `cost-state`. Cause:
    its Tension stated a consequence ("would replace a known total")
    without saying which behaviour it proposed, so "this rule" had two
    readings, and it picked one without asking or giving a reason. Rule
    that applies: "A decision is recorded with its reason"; a Tension
    that needs an answer says what the agent recommends.
21. **Catch.** `src/core/protocol/session-totals.ts` held the session
    totals and the model facts (`TDC`: "what is the responsibility of
    this file?"). Rule that applies: "One responsibility per file".
    Split.
22. **Understanding.** Whether a settled `cost-state` clobbers the
    totals of an unresolved result (`TDC` in `fold-session-entry.ts`).
    Kept: a result is never pending, and the settled gate already keeps
    an older `cost-state` out. The code gave no hint of this, so the
    reason is now a comment at the line.
23. **Understanding.** The agent claimed "a result is never unresolved"
    after reading only `expectsSessionTwin`, not `docs/stream-merging.md`
    (Anton: "This is a fundamental abstraction on which clauctl is
    based"). Rule that applies: "Read and understand existing code
    before proposing changes"; a claim about the merge needs the merge's
    doc. Fix: the edge case and the code comment are corrected.
24. **Catch.** `evidenceless`, an adjective as a value name, written in
    this session (`TDC`). Rule: "A value's name is a noun phrase for
    what it holds". `short-names.ts` does not catch adjectives; see
    `docs/follow-ups/participle-and-adjective-names.md`.
25. **Decision.** A `cost-state` skipped while unsettled was lost when
    no result followed (Anton: "if a result does not later arrive … we've
    effectively ignored the cost-state entry"). Chosen: on an unsettled
    file the entry counts when its total is higher.
26. **Understanding.** "Is there some change … which would have
    prevented you from making the stream merge mistake?" Three gaps:
    `AGENTS.md` did not mention the merge; "no twin" read as "resolves
    at once"; `sessionSettled` skipped twinless nodes without saying
    why. Fixed in `AGENTS.md` and at the two comments.
27. **Decision.** The footer drops the context percentage and gains the
    session's cache share (Anton: the percentage "doesn't take into
    account where the user's autocompact threshold is anyway").
    Follow-on decision by the agent: `contextWindowSize` removed as
    unread; `modelFacts` kept.
