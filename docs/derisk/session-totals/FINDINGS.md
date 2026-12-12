# Session totals: what the CLI reports and stores

Goal: show a session's total spend (dollars, and tokens in/out) in the
TUI footer, tracked in `AgentState`
(`docs/specs/session-totals.md`). First pass, 2026-12-11: SDK 0.3.x
type docs, the CLI 2.1.34x binary bundled with the SDK
(`node_modules/@anthropic-ai/claude-agent-sdk-<platform>-<arch>/claude`;
offsets are bytes), Anton's session files, and two probes against the
answering shim. Nothing is pinned by a test yet; each item says how it
is known. The probes become SDK tests when the feature is implemented.

## The result frame (SDK type docs, `sdk.d.ts`)

- `total_cost_usd` is cumulative for the `query()` call. Each result
  carries the running total, so read the latest and do not sum.
- It covers the same calls as `modelUsage`: the main loop, sub-agents,
  sidechains, billed permission-classifier calls, and stopped or cut
  calls.
- `modelUsage` is a record per model of `inputTokens`, `outputTokens`,
  `cacheReadInputTokens`, `cacheCreationInputTokens` (with optional
  5-minute and 1-hour splits), `thinkingTokens` and `costUSD`. It is
  cumulative in the same way.
- `usage` on the result is the main agent loop only and per turn. The
  type docs say to prefer `modelUsage` for accounting.
- A resumed or forked session "continues from the total its transcript
  saved, when it has one". A mid-session `/clear` resets the total. A
  crash or startup-error result may carry zeroes.
- It is an estimate at Claude Code's list prices (or managed-settings
  prices), not a billing statement.

## The session file stores the total: `cost-state` entries

The premise that session files hold no dollar cost is wrong for current
CLIs.

- A `cost-state` entry (no uuid) holds `totalCostUSD`, `modelUsage` (the
  result frame's shape, per model, with `costUSD`), `totalAPIDuration`,
  `totalToolDuration`, `totalLinesAdded`, `totalLinesRemoved`,
  `totalDuration`, `startTime` and `hasUnknownModelCost`. Schema at
  359981434, builder at 363298068.
- It is a last-wins entry: the loader keeps the last valid one
  (359990671). This is the total a resume continues from.
- It is written rarely, not per turn: 14 entries in the 11,783 lines of
  session 9214a22e, with totals rising from $16.09 to $168.62. Each one
  follows a `last-prompt` entry, and most precede a `compact_boundary`.
  The builder is called from the function that also saves the project's
  last-cost fields (363299312). What triggers that function was not read.
- SDK-hosted sessions write it too. Among Anton's sessions on CLI
  2.1.300 or later with over 100 lines, 7 of 9 `sdk-ts` sessions and 14
  of 17 `cli` sessions have one. The ones without were not examined.
- The earliest CLI version seen writing it is 2.1.195. Older sessions
  have none.
- The builder returns nothing unless the cost ledger belongs to the
  current session (the gate at the start of the builder).
- A second path pushes `cumulative_cost_usd`, cumulative token counts
  and the cost state to the session-state channel when they change
  (401425882). Whether an SDK host can observe that was not read.

## How pi does it

pi prices each response itself. `calculateCost`
(`~/git/earendil-works/pi/packages/ai/src/models.ts`) multiplies the
usage by the model's price table (with tiers and the 1-hour cache-write
rate) and stores the cost in the assistant message's `usage.cost`. The
footer sums `usage` over every session entry, compacted ones included
(`packages/coding-agent/src/modes/interactive/components/footer.ts`). So
pi's total survives restarts because each entry carries its own cost.

clauctl cannot copy that directly: Claude's assistant entries carry
token `usage` and no cost, and clauctl has no price table. A price table
of our own would need a keeper and would still differ from the CLI's
figure.

## What this suggests (not decided)

- **Live:** fold each result frame's `total_cost_usd` and `modelUsage`
  into `AgentState`. They are already cumulative, and they continue
  across a resume when the file has a `cost-state`.
- **Loaded history:** read the last `cost-state` entry. It is exact as
  of when it was written and stale for whatever ran after it in a
  process that then died without writing another.
- **No price table in clauctl.**

## Probe: totals across resumed queries (run 2026-12-11)

`probe-resume-totals.ts` runs five `query()` calls on one scratch
session against the answering shim, each resuming the last, one prompt
each. The shim's replies are priced: Haiku at list price, $0.000006 for
one input and one output token. Not pinned by a test yet.

<!-- dprint-ignore -->
| Run | How the CLI ended | Result's `total_cost_usd` | `cost-state` entries after |
| --- | --- | --- | --- |
| 1 | clean close | 0.000006 | 1 (0.000006) |
| 2 | clean close | 0.000012 | 2 (0.000012) |
| 3 | clean close | 0.000018 | 3 (0.000018) |
| 4 | SIGKILL at the result | 0.000024 | 3 (none written) |
| 5 | clean close | 0.000024 | 4 (0.000024) |

- **A resumed query continues the total.** Each result carries the
  saved total plus the new spend, and `modelUsage` accumulates the same
  way. A daemon or query restart does not lose spend when the CLI exits
  cleanly.
- **`cost-state` is written when the query ends**, not at the result:
  the file has no new entry at the result frame and has one after
  `close()`. The binary also saves on a conversation switch (fork,
  rewind, clear; 381903421) and around compaction (411686080).
- **A killed CLI loses the spend since its last `cost-state`.** Run 5
  resumed from run 3's saved total, so run 4's spend is gone from every
  later figure.
- **The last `cost-state` equals the last result's total** when the CLI
  exited cleanly.

## What this means for clauctl

- No dead reckoning is needed. The latest result frame's
  `total_cost_usd` and `modelUsage` are the session totals, already
  including what the file saved.
- The total belongs to a session file, so it fits in `SessionState`
  beside `lastUsage`. After a `/clear` the new session starts at 0 and
  the old one keeps its own total.
- Before the first result of a daemon run, the last `cost-state` in the
  session's file is the total. The session tracker already emits a
  `sessionEntry` event for an entry without a uuid
  (`SessionTracker.push`), so the fold can read it there.
- Do not sum totals across session files: a fork's total includes its
  parent's.
- The figure moves only at a result frame, so it lags during a turn.
- Spend is undercounted only after a CLI that died without a clean exit.
  clauctl could notice that (a result total it saw exceeds the file's
  last `cost-state` at the next start), but it cannot recover the CLI's
  own figure.

## Probe: turns, `/clear`, fork, rewind, sub-agent (run 2026-12-11)

`probe-clear-fork-totals.ts`, on the shim, $0.000006 per request. Totals
below are in units of that price. Session O is the original, C the one
`/clear` started, F the fork.

<!-- dprint-ignore -->
| Step | Result's session | Result's total | `cost-state` totals in the files after the step |
| --- | --- | --- | --- |
| Query 1, turn 1 | O | 1 | none |
| Query 1, turn 2 | O | 2 | none |
| Query 1, `/clear` | C | 0 | O: 2 |
| Query 1, turns 3 and 4 | C | 1, then 2 | O: 2 |
| Query 1 closed | | | O: 2; C: 2 |
| Query 2: fork of O, one turn | F | 3 | O: 2; C: 2; F: 3 after close |
| Query 3: resume O, one turn | O | 3 | O: 2, 3 |
| Query 4: resume O at its first reply (`resumeSessionAt`), one turn | O | 4 | O: 2, 3, 4 |
| Query 5: resume O, a turn that calls the Agent tool | O | 7, then 8 | O: 2, 3, 4, 8 |

- **The total is per session file.** `/clear` writes the old session's
  `cost-state` and the new session starts at 0. The `/clear` turn's own
  result already names the new session and reports 0 with an empty
  `modelUsage`.
- **Nothing is written between turns.** A file gets a `cost-state` when
  its query ends or the conversation switches away from it.
- **A fork starts from its parent's total** and saves its own
  `cost-state`. The total comes from the parent's last `cost-state`,
  read when the parent is loaded, so it does not depend on which entries
  the fork copies. The parent is unaffected. Summing over files would count
  the parent's spend twice.
- **A rewind keeps the total.** Resuming at an earlier entry continues
  from the last `cost-state`, so the spend of abandoned branches stays
  in the figure. This is the option `set-context` restarts the query
  with (`src/core/options.ts`).
- **Sub-agent requests are in the total.** The Agent turn made three
  requests (the call, the sub-agent's reply, the main loop's reply) and
  the total rose by 3. Sub-agent files hold no `cost-state` (0 of the 24
  under session 9214a22e).
- **Unexplained:** query 5 produced a second result (one more request)
  after the input was closed. It was not examined; a notification turn
  for the sub-agent is the guess.

## Probe: the permission classifier (run 2026-12-11)

`probe-classifier-totals.ts` runs the auto-mode scenario of
`tests/sdk/permission-check-status.test.ts` on the shim: one Bash call
that the classifier checks, then a reply.

- **The classifier is not a request of its own.** The CLI sent two
  `/v1/messages` requests, both the main loop's. The verdict comes back
  inside the main response (`safeguard_results` in `message_delta`;
  `docs/derisk/hook-events/FINDINGS.md`).
- **So nothing is broken out for it.** The result's `modelUsage` and the
  `cost-state` entry hold one model, the main loop's, with two requests'
  tokens. If the API bills the check, it can only arrive in that
  response's usage, under the main model.
- **Live, against the API** (`probe-classifier-live.ts`, Haiku, one
  turn, $0.04): the classifier denied the Bash call (a
  `permission_denied` frame). The result's `modelUsage` and the
  `cost-state` entry again hold only the main model. The total is
  exactly the two responses' tokens at Haiku's list price (18 input, 442
  output, 15,884 cache read, 18,209 one-hour cache write: $0.0402344),
  so the check adds no tokens and no cost to the CLI's figure.
- The SDK type docs' "billed permission-classifier calls" may describe
  another path (an older client-side classifier). Not examined.

## Still open

1. **clauctl's daemon, end to end.** The daemon's query endings were
   read, not run (`teardownQuery`, `restartQuery` and shutdown in
   `src/core/protocol-server/daemon.ts` all let the CLI exit). Session
   9214a22e, a clauctl agent, has `cost-state` entries at points with no
   compaction, which fits. A daemon that is itself killed is the losing
   case. Pin with a test when implementing.
2. **The second result in query 5** (above).
