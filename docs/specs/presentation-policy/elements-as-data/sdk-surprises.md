# Spec: SDK surprises — undeclared frames, the auto-compact anchor, anomaly notices

> Status: **overview; phase specs, where one is needed, go under
> docs/specs/presentation-policy/elements-as-data/sdk-surprises/ as each
> phase starts.** Derisked with Anton 2026-12-05. Lands with the
> elements-as-data step 6a work
> ([step-6a-subscribe-with-entries.md](step-6a-subscribe-with-entries.md)),
> which is in progress in another worktree.
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

This is an overview: it fixes the decisions made so far and the order of
the phases. What a phase leaves open is settled in its phase spec or, when
the phase is small, in its task.

# SPEC

## Problem

Three defects, found from one TUI crash report (2026-12-05), share a
cause: clauctl relied on something about the Claude CLI that no check
keeps true.

1. **An undeclared frame crashes the TUI.** When a prompt is submitted
   while the agent is mid-turn, the CLI emits a `command_lifecycle` frame
   on the query stream. The SDK's `SDKMessage` union (sdk.d.ts 0.3.332)
   does not declare it. Product code types the stream as `SDKMessage`, so
   exhaustive switches over `message.type` compile as total and return
   `undefined` at runtime. `sdkMessageNotices`
   (src/view/element/notice-builders.ts) is one: a live attach dies with
   `Cannot read properties of undefined (reading 'length')`, and a
   reattach dies in `Transcript.placeElements` with `(reading 'kind')`.
   The SDK tests already knew the frame is undeclared
   (`CommandLifecycleMessage` in tests/sdk/stamped-input.ts); that
   knowledge never reached the product type.
2. **Auto-compaction breaks the anchor rule.** The daemon assumes a
   compact boundary's anchor (its summary) is the very next entry
   (`awaitingAnchorAnomaly`, src/core/protocol-server/tracked-session-log.ts).
   For a boundary with `trigger: "auto"` the CLI writes three attachments
   (`instructions`, `session_context`, `date`) between the boundary and
   the summary; for `trigger: "manual"` it writes none. Each intervening
   entry raises an `awaiting-anchor` anomaly, live and again at every
   startup scan. No SDK test pins the rule, and the SDK tests only run
   manual `/compact`.
3. **A live anomaly notice vanishes before the user can see it.** A
   `trackerAnomaly` notice is drawn once, when its event arrives. The
   anomalies of defect 2 arrive just before the boundary's
   `contextChanged`, whose transcript rebuild discards them. Anomalies
   cluster around context resets, so the notices most worth seeing are
   the ones most likely to be wiped.

## Success criteria

1. Sending a prompt mid-turn does not crash an attached TUI, live or on
   reattach. A regression test feeds the captured `command_lifecycle`
   frames (`queued`, `started`) through the mounted interactive mode
   (src/tui/interactive-mode/tests/mount.ts).
2. Product code types the query stream as what the CLI sends: the SDK's
   declared union plus the undeclared frames we know of.
3. Three keepers hold that type to the CLI:
   - **No surprises.** Every frame any live SDK test receives is a known
     frame; a test that receives another fails.
   - **The workaround is still needed.** Typecheck fails when the SDK
     starts declaring a frame we declare ourselves.
   - **The runtime table matches the type.** The compiler rejects a known
     frame type missing from the table the runtime check reads.
4. A frame outside the known set that reaches the daemon is not folded,
   and never travels as an `sdkMessage`: it is passed on as an
   `unknownSdkFrame` event and reported as an anomaly that names the
   frame's type, subtype, uuid and field names, not its contents.
5. A live SDK test provokes an auto-compaction and pins, for the auto and
   the manual trigger: the order of entries from the boundary to its
   anchor, and the order in which those entries reach the assistant's
   context (the captured API request).
6. `src/loader-oracle/` matches the bundled CLI's loader (2.1.332) in
   full; the audit's findings are recorded, and any difference is fixed.
7. An auto-compaction raises no anomaly, and the context tree, the
   display tree and the loader oracle order the boundary's entries as
   criterion 5 pins them.
8. An anomaly notice the user has not acknowledged survives a transcript
   rebuild (rule below).
9. docs/stream-merging.md states what a late subscriber sees, and no
   longer says clauctl does not stamp `SDKUserMessage.uuid`.
10. docs/claude-agent-sdk.md lists the undeclared frames and names
    `UndeclaredSdkFrame` and its keepers.
11. skills/update-claude-agent-sdk/SKILL.md says: a frame or field the SDK
    tests must declare themselves is declared in product code
    (`UndeclaredSdkFrame`), and docs/claude-agent-sdk.md is updated with
    it.

## Decisions

### Frames (phase 1)

Type design, approved:

```ts
// src/core/protocol/sdk-frame.ts — what the Query yields

/** Sent per uuid-stamped submission; absent from sdk.d.ts. */
export interface CommandLifecycleFrame {
  type: "command_lifecycle";
  command_uuid: UUID;
  state: "queued" | "started" | "completed" | "cancelled";
  uuid: UUID;
  session_id: string;
}

/** Frames the CLI sends that the SDK does not declare. */
export type UndeclaredSdkFrame = CommandLifecycleFrame;

export type SdkFrame = SDKMessage | UndeclaredSdkFrame;

/** `frame` as an `SdkFrame` when its `type` (and `subtype`, for a
 *  `system` frame) is one we know; undefined for a surprise. */
export function knownSdkFrame(frame: unknown): SdkFrame | undefined;

// src/core/protocol/tracker-anomaly.ts — `TrackerAnomaly["kind"]` gains
//   "unknown-frame"

// tests/sdk/harness.ts — the only importer of the SDK's `query` under
// tests/sdk (eslint `no-restricted-imports`); every test calls this one.
/** The SDK's `query`; iterating it fails on a frame `knownSdkFrame`
 *  rejects. */
export function query(params: Parameters<typeof sdkQuery>[0]): Query;
```

- `AgentEvent`'s `sdkMessage.message` is an `SdkFrame`.
  The event keeps its names (`sdkMessage`, `message`) in phase 1. They
  should become `sdkFrame` and `frame`: the field no longer holds an
  `SDKMessage` (a change of meaning is a rename), and "frame" is already
  the codebase's word for one item of the query stream (`assistantFrame`,
  `UserFrame`, `FrameElements`), with no other sense in src/. The rename
  is a wire-protocol change that touches every consumer, so it is its own
  mechanical task after step 6a merges, not part of phase 1 (tg f2505723).
- The daemon's frame loop calls `knownSdkFrame` on each frame. On
  `undefined` it reports `unknown-frame`, does not fold the frame, and
  passes it on as an `unknownSdkFrame` event, never as an `sdkMessage`
  (review round 2: a consumer of the event stream expects every frame).
- Every switch over a frame's `type` names `command_lifecycle`. No switch
  gains a `default`: the type is closed, and the boundary check is what
  makes it true at runtime.
- tests/sdk/stamped-input.ts imports `CommandLifecycleFrame`; its local
  `CommandLifecycleMessage` is deleted.
- The daemon always runs the SDK's bundled CLI
  (`pathToClaudeCodeExecutable` is invariant), so the SDK tests exercise
  the CLI that product code meets.

Data flow, live:

1. The `Query` yields a frame to the daemon's frame loop.
2. The loop calls `knownSdkFrame`. A known frame continues as today:
   deduped, folded, broadcast as `sdkMessage`.
3. An unknown frame goes no further. The hub reports a `trackerAnomaly`
   of kind `unknown-frame` on the `query` stream and writes the bundle.
   The anomaly's `detail` says what the frame is without its contents:
   its `type`, `subtype`, `uuid` and top-level field names. A bundle
   holds nothing a user would hesitate to share.

### The anchor (phase 2)

- The scenario lowers `autoCompactWindow` in the test's config directory,
  so an auto-compaction is cheap to provoke. (Observed: a window of
  220000 compacts at about 185k tokens, so the CLI keeps a buffer of
  about 35k.)
- The CLI's behaviour is established from two sources: the captured API
  request (tests/sdk/capture-inference-request.ts) and the bundled CLI's
  loader code.
- The loader-oracle audit is a full audit, not only the boundary path.
  The expectation is that nothing changes.
  - One known input (Anton, 2026-12-09): a session with a manual
    compaction and a preserved segment fails
    `capture-api-request.ts --check` from `messages[0]` on, under
    2.1.332 and 2.1.337 alike
    (`docs/follow-ups/api-messages-check-failures.md`, section 2). The
    audit checks whether the loader oracle explains it.
  - `scripts/binary-read/anchor-diff.py` diffs the code around a binary
    anchor between two CLI binaries (2.1.337 is the last it can read).
- The new anchor rule, and whether the display tree changes, follow from
  what those establish; the phase settles them.
- **Settled (2026-12-10).** Pinned by `tests/sdk/auto-compact.test.ts` on
  CLI 2.1.337:
  - Auto trigger: boundary → `instructions` → `session_context` → `date`
    → summary. `instructions` is written only when a CLAUDE.md applies.
  - Manual trigger: boundary → summary.
  - Both: each entry parents on the entry before it, and the boundary
    names the summary as its anchor when the compaction preserves a
    segment.
  - The request sent after the compaction by the same process and the
    one sent after a resume carry the same messages.
- **The anchor rule (Anton, 2026-12-10).** While a boundary awaits its
  anchor, each new entry must parent on the entry before it, starting at
  the boundary and including the anchor; an entry off that chain raises
  `awaiting-anchor` (`anchorChainStep`,
  src/core/protocol-server/tracked-session-log.ts). An entry without a
  uuid is on no chain and is skipped. The SDK test runs the rule over
  the files the CLI wrote.
  Rejected: an allow-list of the three attachment types, which raises
  anomalies when the CLI adds a fourth; dropping the check, which lets a
  CLI that writes other entries before the anchor go unnoticed.
- **The trees do not change.** The test compares the resumed request with
  the conversion of the context tree, the context tree with the loader
  oracle, and the display path with the file order of the boundary's
  entries; all agree.
- **The scenario costs nothing.** The CLI measures the context from the
  `usage` the API reports, so the answering shim claims 90,000 input
  tokens on one reply and the next prompt compacts. How the threshold is
  computed: `docs/derisk/auto-compact/FINDINGS.md`.

### Anomaly notices (phase 3)

- **Unacknowledged notices.** The TUI keeps a list of unacknowledged
  anomaly notices. A `trackerAnomaly` notice is appended when it is
  drawn.
- **Acknowledging interaction.** Submitting a prompt, answering a
  permission request, answering an AskUserQuestion, or changing the
  context (`/tree` navigation, a rewind), in this TUI. Each clears the
  list when the user acts, before its request is sent: an anomaly the
  action itself provokes arrives afterwards and is unacknowledged. A
  context change made elsewhere (another client, `clauctl set-context`)
  clears nothing.
- **At a rebuild.** Every transcript rebuild (`contextChanged`,
  `scanComplete`) redraws the list's notices at the bottom of the rebuilt
  transcript, in arrival order; they stay in the list. A notice no longer
  in the list is not redrawn.
- **Between rebuilds.** Nothing moves or disappears, acknowledged or not.
- **No session filter.** A listed notice is redrawn whichever session
  file it concerned.
- **Only anomalies.** Every other event-only notice (`compacting`,
  permission notices, `turnFailed`, `notification`) is dropped by a
  rebuild, as today.
- The list is not in `AgentState`: a notice is gone on reattach.
- **Settled (Anton, 2026-12-10).** The rule as built is in
  docs/session-views.md, "Unacknowledged notices"; where it differs from
  the bullets above, it wins.
  - **Types.** `UnacknowledgedNotice` is
    `{ kind: "trackerAnomaly"; event } | { kind: "startupWarning"; text }`
    (src/tui/interactive-mode/unacknowledged-notice.ts). The list holds
    the whole event.
  - **Listed on arrival, not when drawn.** An anomaly reported inside a
    scan window is drawn by the rebuild that closes the window. Before,
    it was never shown.
  - **Startup warnings follow the same rule** (tg f7b3fcc8, added
    2026-12-06). They head the transcript at attach and are at the bottom
    after a rebuild, until acknowledged.
  - **A redrawn notice is unkeyed.** It sits below the pending items and
    joins the resolved part when they do. A rebuild's replay of a pending
    anomaly report draws nothing, so no notice is drawn twice and an
    acknowledged one does not come back.
  - **A local command acknowledges nothing** (`/model`, `/effort`,
    `/tree` before a pick, `/keybindings`).
  - **An action inside a scan window acknowledges nothing**: the
    transcript is blank there, so no notice is on screen (review).
  - **A `conversation_reset` frame counts as a rebuild**: its arrival
    empties the transcript, so the list is drawn again under it (review;
    Anton agreed).
  - **An interrupt and a permission-mode change acknowledge nothing**:
    the rule names four interactions and these are not among them
    (Anton agreed).
  - **No suppression.** An `unknown-frame` notice is shown to every user:
    Anton wants a user who meets one to contact him. tg 88c0 first adds
    the system subtypes the CLI can send, so that the notice is rare. No
    anomaly kind is hidden, so the question whether `head-mismatch`
    follows does not arise.

### Docs

- docs/stream-merging.md, "Anomalies": what the session file holds is
  recovered and shown on attach; some things (an anomaly report among
  them) only a subscriber attached when they happen sees. A scan-time
  anomaly reaching no client is expected.
- docs/stream-merging.md, classification table: the `user` prompts row
  says clauctl does not stamp `SDKUserMessage.uuid`; it does
  (src/core/protocol-server/event-hub.ts). Both are fixed in phase 1.
- docs/claude-agent-sdk.md and the SDK-bump skill: criteria 10 and 11.

## Example

A session auto-compacts while a TUI is attached.

- Today: the boundary arrives, then three attachments, each raising an
  `awaiting-anchor` anomaly whose notice is drawn; the summary arrives,
  `contextChanged` rebuilds the transcript, and the notices are gone.
- After phase 2: no anomaly.
- After phase 3, for an anomaly that does occur in that window: its
  notice is at the bottom of the rebuilt transcript. The user submits a
  prompt; the notice stays where it is. At the next compaction it is not
  redrawn.

## Cost

- One table lookup per frame at the daemon boundary.
- The auto-compact SDK test spends a lowered context window of tokens per
  live run.

## Phases

1. **Frames.** Delivers criteria 1–4. Leaves the notice builders'
   placement code alone beyond the new case.
2. **The anchor.** Delivers criteria 5–7: the loader-oracle audit, then
   the auto-compact scenario, then the tracker and tree changes they call
   for.
3. **Anomaly notices.** Delivers criterion 8. Starts after step 6a
   merges: that work removes `releasedNotices`, `reloadHistory` and
   `heldLiveEvents`, the code this phase touches.

Criteria 9–11 (docs and the SDK-bump skill) land with phase 1. Each phase
ends with its own critical review (spec skill's review.md).

## Non-goals

- Showing scan-time anomalies to a client that attaches later.
- Keeping anomalies in `AgentState` or across a daemon restart.
- The `EPIPE` crash of `clauctl get-entries | <command that exits>`: its
  own task under task de59, outside this spec.
- Widening the anomaly bundle's event summaries:
  docs/follow-ups/anomaly-bundle-event-summaries.md.

# IMPLEMENTATION IDEAS

- **Evidence for defect 1.** A `tail --type events --json` of a live
  session, with every `sdkMessage` run through `sdkMessageNotices`: the
  only frame returning `undefined` was
  `{"type":"command_lifecycle","command_uuid":…,"state":"queued","uuid":…,"session_id":…}`,
  beside the `userMessageQueued` of a mid-turn prompt; a `"started"`
  frame followed. The crash was not at attach: the fullscreen TUI
  restores the pre-attach screen on exit, so the attach command's output
  is followed directly by the error.
- **Why no test caught defect 1.** The switch arrived in `ec4238d`
  (elements-as-data step 6a, 2026-11-28), after the SDK bump (`76355a9`);
  the daemon has stamped uuids since `b69e921` (2026-09-20). SDK tests pin
  the CLI and unit tests use hand-built declared frames: nothing fed a
  live frame through product consumers.
- **Switches over `message.type` with no default** (each needs the new
  case): src/tui/transcript/transcript.ts, src/format/messages.ts,
  src/format/sdk-message.ts, src/view/element/notice-builders.ts.
  `systemMessageNotices` has the same hole for an unknown `subtype`,
  which `knownSdkFrame` closes at the boundary.
- **A second place that already knew.** `expectsSessionTwin`
  (src/core/agent-state/stream-classification.ts) ends with "The CLI can
  send types beyond the SDK's declared union" and a `return "none"` after
  its switch. With `SdkFrame` it names `command_lifecycle` (`"none"`) and
  the trailing return goes.
- **Where the boundary is.** The frame loop is `for await (const message
of q)` in src/core/protocol-server/daemon.ts, which hands each frame to
  `EventHub.observeSdkMessage`. The loop narrows with `knownSdkFrame`;
  `observeSdkMessage` and `QueueModel.observeSdkMessage` take an
  `SdkFrame`. An unknown frame is reported the way the tracker reports
  its own anomalies: `hub.emit({ kind: "trackerAnomaly", stream: "query",
anomaly })`.
- **The bundle does not hold the frame.** `TrackerAnomaly` stays
  `{ kind, detail: string }`. An earlier draft added the whole frame to
  the bundle; a bundle must be shareable, so `detail` names the frame's
  `type`, `subtype`, `uuid` and field names only.
- **Bundle summaries, a separate task.** The per-event summary in
  src/core/protocol-server/anomaly-bundle.ts is arguably too restrictive
  for diagnosis: `userMessageQueued` could give the message uuid (not its
  content), and metadata-only events such as `controlApplied` could go in
  whole. Not part of this spec.
- **The "no surprises" keeper needs one place every test's frames
  pass.** Today 25 files under tests/sdk call the SDK's
  `query` directly. Approved: tests/sdk/harness.ts exports
  `query(params): Query`, the SDK's `query` whose iteration asserts
  `knownSdkFrame` on each frame; every test imports that one; an eslint
  `no-restricted-imports` rule forbids importing `query` from the SDK
  under tests/sdk outside harness.ts.
- **The runtime table.** A record keyed by `SdkFrame["type"]`, and one
  keyed by the `system` subtypes, so a missing key fails to compile.
- **The "still undeclared" keeper.** A type-level assertion that
  `UndeclaredSdkFrame["type"]` is not assignable to `SDKMessage["type"]`;
  it runs in `npm run ready`, without a live run.
- **Evidence for defect 2.** In one session file (CLI 2.1.280, 26
  boundaries) every `auto` boundary has the three attachments before its
  anchor and every `manual` boundary has none. The parent chain runs
  boundary → `instructions` → `session_context` → `date` → summary, and
  the summary's timestamp is earlier than the attachments'. The
  checked-in capture
  (docs/derisk/compact-boundary-injection/captures/p0b-native-compact-post-compact.jsonl)
  is a manual compact. No boundary written by 2.1.332 has been examined.
- **Phase 2's first step:** the smallest `autoCompactWindow` the CLI
  honours.
- **Evidence for defect 3.** Scan-time anomalies are folded before any
  client subscribes and are not in the session file. The live wipe is
  inferred from the code (`rebuildTranscript` resets the transcript; an
  event-only notice is drawn once) and from two bundles written at the
  moment of a live auto-compaction; phase 3 confirms it with the mount
  harness first.
- **Phase 3 and the bottom of the transcript.** An unkeyed item joins
  the pending part while anything pends; where the redrawn notices sit
  relative to pending events is settled against the post-6a code.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

Task graph: parent task tg d5e9aa74, under the clauctl umbrella de59e1f2.

- [x] Task 1: phase 1, frames (with the docs changes) (tg 6779df01)
- [x] Task 2: phase 2, loader-oracle audit (tg def6680a)
- [x] Task 3: phase 2, auto-compact scenario and the anchor rule (tg b558f36c)
- [x] Task 4: phase 3, anomaly notices (tg f7b3fcc8)
- [x] Task 5: triage the 44 undeclared `system` subtypes (tg 88c05bf2)

## Undeclared subtype triage (tg 88c05bf2, 2026-12-10)

Record: docs/derisk/undeclared-system-frames/FINDINGS.md.

- Six subtypes arrive in a plain local session and are now undeclared
  frames, pinned by tests/sdk/undeclared-system-frames.test.ts:
  `model_fallback`, `per_turn_effort_changed`, `dev_intent`,
  `vcs_state_changed`, `code_change_published`, `session_title_changed`.
  The view ignores them (docs/follow-ups/undeclared-frame-displays.md).
- **Decision (Anton): unpinned frames.** Nine subtypes the CLI's code can
  send, and no test has provoked, are accepted by subtype and ignored
  (`UnpinnedSystemFrame`), so that a user with a mod meets no
  `unknown-frame` notice per frame. The SDK test harness fails a test
  that receives one, which is how one gets pinned.
- **Decision (Anton): `peer_message_hold` and `model_consent_fallback`
  stay unknown.** Their arrival means the user is missing something, and
  the anomaly is the only sign of it.
- The other 25 need an opt-in clauctl does not make, or cannot arrive
  locally; this rests on a reading of the 2.1.337 binary, not on a test.
- A fresh-context reviewer read this task's change against 1d7bec8d. Its main finding: `model_fallback` has a session-file twin with the same uuid, so its twin expectation is `possible` (pinned in tests/sdk/undeclared-system-frames.test.ts). It also had the test isolate git config and assert each frame's `uuid` and `session_id`, and had claims read from the binary but not pinned labelled as such (FINDINGS.md).
- Open: docs/follow-ups/undeclared-frames-unpinned.md.

## Phase 3, unacknowledged notices (2026-12-10)

- **Wipe confirmed first.** A throwaway mounted test drew an anomaly
  notice between two entries; a `contextChanged` rebuild removed it.
- **Built** as "Anomaly notices (phase 3) > Settled" describes. Tests:
  src/tui/interactive-mode/interactive-mode.unacknowledged-notices.test.ts.
- **Test helpers moved.** `attachModeUnderTest`, `transcriptParts` and
  `transcriptLines` are in src/tui/interactive-mode/tests/mode-under-test.ts,
  shared by the resolution test and the new one.
- **Found while testing.** The tree selector lays out its rows when it
  renders, so a key sent before its first render picks nothing. A real
  terminal always renders first; a mounted test must read the screen
  before it sends the key.
- **Review (fresh-context agent), all fixed.**
  - An acknowledging action inside a scan window emptied the list of an
    anomaly the blank transcript never showed.
  - A `conversation_reset` frame emptied the transcript and the notices
    stayed gone until the next rebuild.
  - The anomaly's arrival was drawn in `handleEvent`, beside
    `renderArrival`; it is back in `renderArrival`, and the rebuild's
    replay skips anomaly reports.
  - `TrackerAnomalyEvent` separated `Unstamped` from its doc comment.
  - The doc did not say what an interrupt or a permission-mode change
    does, and the glossary entry used two terms it did not define.
  - Test gaps: joining the resolved part, a report pending at a rebuild,
    the busy gate, arrival order.
- **Not tested.** An AskUserQuestion answer (it shares
  `sendPermissionResponse` with a permission answer, which is tested);
  `/effort`, `/keybindings` and a cancelled `/tree` as local commands;
  the absence of a session filter.
- **Not done.** src/tui/interactive-mode/interactive-mode.ts was over the
  1000-line ceiling before this phase (1064) and is 1108 after it.

## Phase 2b, auto-compact scenario and the anchor rule (2026-12-10)

No phase spec; the decisions are under "The anchor (phase 2)".

- `tests/sdk/auto-compact.test.ts` pins criterion 5 for both triggers and
  checks criterion 7's trees against it. It runs against the answering
  shim.
- `anchorChainStep` replaces the next-entry check; a unit test feeds it
  the auto-compaction chain.
- The answering shim's replies can state `inputTokens`. Every reply has
  its own message id, as the API gives; with one shared id a compaction
  fails or preserves no segment. Five hook-events literals whose
  scenarios compact were regenerated for it.
- Review (fresh-context agent): entries without a uuid raised the
  anomaly and the SDK test filtered them out; the anchor's own parent
  was unchecked; the tip did not follow a second boundary; the shim
  ignored the new fields on non-streaming replies. All fixed, and the
  SDK test now runs `anchorChainStep` over the real files. Left as
  history: `docs/specs/session-tracker.md` and its phase 3 spec still
  describe the next-entry rule.
- Deviation from the brief: no live API run was needed, so the smallest
  `autoCompactWindow` was read from the source (100,000) instead of
  searched for.

## Phase 2a, loader-oracle audit (closed 2026-12-10)

No phase spec; the record is `docs/derisk/loader-oracle/FINDINGS.md`.

- The oracle was audited against the CLI 2.1.337 source, the last
  readable version; the source regions are archived beside the findings.
- Fixed in the oracle: rows trailing the leaf load (D1, probe p22), a
  uuid counts at its first occurrence (D2), a tail chain under an
  on-chain tail row goes right after it (D5). The product trees needed
  no change.
- Documented divergences, listed in the oracle's file comment: D3, D4,
  D6, D9 (probe p23), D10, and the CLI's separate reader for files over
  5 MB.
- Accepted divergence: a native rewind past a compaction
  (`docs/specs/context-tree.md`, Edge cases).
- For phase 2b: the loader does not reorder boundary, attachments and
  summary (FINDINGS, "Order of boundary, attachments and summary").

## Phase 1 (started 2026-12-07, after the rebase onto step 6a)

Decisions made at the start, with Anton:

- No phase spec: the overview and tg 6779df01 cover it.
- `EventHub.reportUnknownFrame(frame: unknown): void` is added to the
  type design. `EventHub.emit` could carry the anomaly, but it writes a
  bundle for each one.
- One bundle per type/subtype per daemon process; every occurrence still
  emits a `trackerAnomaly` event (so the TUI draws a notice each time) and
  repeats name the first bundle. Reason: a frequent unknown frame should be
  loud to the user without filling the disk.
- `command_lifecycle` is not shown in the transcript: `queued`, `started`
  and `completed` repeat what the TUI shows already. `cancelled` is news,
  and the frames could replace the queue model's inferred dequeues; both
  are follow-up material, not phase 1.
- One full `npm run test:sdk` at the end of the phase (approved).

Implementation notes:

- The landed step 6a no longer crashes on `command_lifecycle`: the TUI's
  live path goes through `Transcript.append`, whose `void` switch ignores
  an unnamed type, and nothing in the TUI calls `eventNotices` for an
  `sdkMessage`. The crash was in the pre-merge 6a build. The mounted test
  (interactive-mode.resolution.test.ts) therefore cannot be shown red; the
  red-capable regression test is "a command_lifecycle frame gives no
  notice" (notice-builders.test.ts).
- `knownSdkFrame` checks `type` and, for `system`, `subtype`: the only
  discriminants product code switches on exhaustively.
- `sessionAppended.message` stays `SDKMessage`: it is built from an entry.
- Found by the hub test: two bundles written in one millisecond shared a
  file name, the second overwriting the first (anomalies come in bursts).
  `AnomalyRecorder.write` now suffixes `-2`, `-3`, ….
- The formatter test that pinned `[rare_variant]` for an undeclared type
  now pins `[command_lifecycle]`: the fallback after the switch is gone,
  as the type is closed at the daemon.
- The lifecycle frame's ids are plain `UUID` (SDK-defined names); the two
  SDK tests that key a map by prompt id brand `command_uuid` with
  `asEntryId`.

Review (fresh-context reviewer, 2026-12-07). Fixed: names (`streamItem`,
`announceAnomaly`, `statusFrame`), the prose it tripped on, the bundle
name's doc, the unverified `cancelled` claim in docs/claude-agent-sdk.md
(now cites its evidence and says which half is believed), and the bundle
naming (stateless: exclusive create, next free suffix). Verified by the
reviewer: the two tables and `stillUndeclared` fail to compile in the
three situations criterion 3 names; the harness's `query` must override
`[Symbol.asyncIterator]` because the SDK's returns its inner generator;
an unknown frame's detail holds no field value. Standing, with reasons:

- The bundle-per-class key uses `subtype` for every type, though
  `knownSdkFrame` reads it for `system` only. An unknown type with many
  subtypes writes a bundle each: wanted, each is a different frame.
- The once-per-class rule stays in the hub, not `AnomalyRecorder`: the
  recorder knows anomalies, not frame classes.
- `stillUndeclared` compares `type` only; a comment at the keeper says it
  must be widened before an undeclared `system` subtype is declared.
- The eslint rule restricts the named `query` import only; no test uses
  another entry point.

Live run (`npm run test:sdk`, 2026-12-07): stopped at the 2 h limit, not
complete. 210 tests passed. Results:

- **The keeper found a second undeclared frame**, in
  tests/sdk/amend-allow.test.ts ("disableAllHooks in settings does not
  suppress callback hooks"):
  `{"type":"system","subtype":"ui_invalidate","event":"ui.render","uuid":…,"session_id":…}`.
  Not yet declared: it is a `system` subtype, so `stillUndeclared` must
  first compare type/subtype pairs (see Tensions).
- That failure hung its test file for the whole 2 h: the check threw from
  `next` and the CLI stayed alive. Fixed afterwards: `query` closes the
  Query before throwing. Not yet confirmed by a live run.
- "7. a subagent can launch its own subagent…" failed an assertion
  (`expected: true`); not investigated, cause unknown.
- The run rewrote checked-in captures (docs/derisk/*/captures,
  tests/sdk/**/generated); they are from an incomplete run.
- CLI processes from the run may still be alive; none were killed (the
  machine also runs other agents' CLIs).

Review round 2 (Anton's TDC comments on the phase 1 commit, 2026-12-08).
Decisions and what changed:

- **An unknown frame is passed on, not dropped.** A consumer that
  filters the event stream for SDK frames expects all of them. New event
  kind `unknownSdkFrame { nodeId, frame: unknown }`, emitted before the
  `unknown-frame` anomaly. Rejected: a catch-all member of `SdkFrame`
  (`type: string` overlaps every member, so switches on `type` stop
  narrowing and stop flagging a missing case, which is defect 1).
  `EventHub.reportUnknownFrame` became `observeUnknownSdkFrame`, parallel
  to `observeSdkMessage`: it now emits the frame's event too.
- **Unknown `system` subtypes stay unknown frames.** `systemMessageNotices`
  switches on `subtype` with no fallback, so an unknown subtype typed as
  a `system` frame would return `undefined` there: defect 1 again. The
  cost is a notice per occurrence of a new harmless subtype until it is
  declared; accepted, by the rule that a frequent unknown is loud.
- **`system/ui_invalidate` is declared** (`UiInvalidateFrame`), with no
  notice. `stillUndeclared` now compares `type`, and `type/subtype` for
  `system` frames (`FrameClass`). What the frame is for:
  docs/claude-agent-sdk.md and docs/follow-ups/mods-ui-engine.md.
- **The harness `query` returns `SdkFrameQuery`**, a `Query` that yields
  `SdkFrame`. The SDK tests hold frames as `SdkFrame`; the casts are
  gone, and tests/sdk/hook-events/timeline.ts's two switches now list
  `command_lifecycle` and `ui_invalidate` (the compiler flagged both).
- **A hung live run cannot recur the same way.** `query` closes the Query
  before it throws, the harness closes every Query a test file started
  when its tests end, and amend-allow.test.ts's `finally` closes its
  session (it cleared the timer that would have).
- `unknownFrameClass` moved to src/core/protocol/sdk-frame.ts: the event
  formatter (src/format/events.ts) is its second user.
- `stringField` comes from src/core/generated/util.ts; the local copy is
  gone. `isCommandLifecycle` and clear-session's `StreamMessage` alias are
  gone (a one-line predicate and an alias of `SdkFrame`).
- Every variable holding an `EventHub` is named `eventHub`
  (event-hub.test.ts, permission-broker.test.ts, request-handlers.ts,
  scripts/diagnostic/tracker-memory.ts), by scripts/code-transformation/rename.ts.
- The same-millisecond bundle suffix was observed, not speculated: the
  hub test's back-to-back reports overwrote one another.
- Deferred to tg f2505723, with the event rename: parameters and locals
  named `message` that hold an `SdkFrame`, and src/format/sdk-message.ts
  → sdk-frame.ts. One mechanical commit, reviewed as a rename list.
- The 2026-12-07 failure of "7. a subagent can launch its own subagent":
  the timeline holds one `task_started`; the outer subagent never made
  the nested `Agent` call. Model variance or a real change, undecided on
  one run; the second live run answers it.
- Follow-up docs written: docs/follow-ups/queued-prompt-lifecycle-and-cancel.md
  (lifecycle frames as queue-model input, `cancel_async_message`) and
  docs/follow-ups/mods-ui-engine.md.

Review round 3 (Anton's TDC comments, commit c97e807, 2026-12-08):

- An `unknownSdkFrame` event's `nodeId` is the frame's own uuid when it
  has a well-formed one (as for `sdkMessage`), a hub stamp otherwise; its
  twin on the session stream is `possible`, since nothing says whether
  the file records a frame we do not know. Pinned in the hub test.
- Why an unknown frame is a kind of its own is stated in living text: the
  comment at the kind (src/core/protocol/agent-event.ts) and
  docs/protocol.md, "The event stream".
- docs/protocol.md folds `unknownSdkFrame` into the `sdkMessage` bullet,
  so "three kinds of member" stays true.
- SDK test names: `PromptContext.query` (was `session`), the
  `frame` observation and `onFrame` in input-needed.test.ts,
  `resumedFrames`, `appendedEntries`, `failedFrames`.
- Wide markdown tables carry `<!-- dprint-ignore -->` (52 tables in 36
  files, found by a separator row with a run of 100 dashes); the rule is
  in docs/AGENTS.md, "Tables".

Second live run (Anton, 2026-12-08, after review round 3): the full
`npm run test:sdk` passed. That confirms `ui_invalidate` is the only new
frame, the harness's close-on-end hook, and that the nested-subagent
failure of the first run was model variance.

**Phase 1 is complete** (criteria 1–4 and 9–11). Carried to tg f2505723:
the `message` → `frame` renames, src/format/sdk-message.ts → sdk-frame.ts,
and the SDK tests' Query names (`session`/`turn` → `liveQuery`,
`sessionError` → `queryError`, `SESSION_TIMEOUT_MS` → `QUERY_TIMEOUT_MS`;
list drafted in review round 4, below).

Review round 4 (commit f2ad6b8): SDK test code calls a Query a session
(`startSession`, `sessionStarted`, `sessionEnded`, `activeSession` in
tests/sdk/hook-events/run.ts; `session` in amend-allow and
steer-slash-trim) or a turn (four files). Agreed names: `liveQuery`,
`liveQueryStarted`, `resolveLiveQuery`, `isLiveQueryEnded`, `queryError`,
`QUERY_TIMEOUT_MS`. tests/sdk/harness.ts is not affected: it says
"session" only for the conversation. Not applied in phase 1.

## Rename (tg f2505723, 2026-12-08)

Done as one mechanical change after phase 1. Review it by
`sdk-surprises.renames.txt` (the list applied with
scripts/code-transformation/rename.ts) plus these hand edits:

- The event kind `"sdkMessage"` → `"sdkFrame"` (a string literal) and its
  field `message` → `frame` (declaration by hand, uses by
  `rename-property-uses.ts message frame`). `sessionAppended.message`
  keeps its name: it holds an `SDKMessage`.
- `EventHub.observeSdkMessage` → `observeSdkFrame` (rename.ts does not
  find methods) and `HookRun.sessionError`/the `sessionError` timeline
  section → `queryError`, by text replacement. The second also rewrote
  the key in tests/sdk/hook-events/generated/, which is what regenerating
  would write.
- Files: src/format/sdk-message(.test).ts → sdk-frame(.test).ts,
  src/core/agent-state/fold-sdk-message.ts → fold-sdk-frame.ts.
- Comments and living docs (docs/*.md, docs/follow-ups/) say `sdkFrame`
  and "frame". Closed specs, and the derisk capture
  docs/derisk/echoed-message-placement/captures/phase2-assumptions-tail.jsonl,
  keep the old kind: they are history and no test reads them.

Names where the parallel was not obvious:

- The test helpers named `sdkMessage` build an `AgentEvent`, so they
  became `sdkFrameEvent`, not `sdkFrame`.
- `Transcript.appendFrame` takes its parameter as `sdkFrame`, because
  `frame` there is already an `AssistantFrame`. The TUI's "transcript
  frame" (src/tui/transcript/transcript-frames.ts) and the glossary's
  **frame** are two meanings of one word; not resolved here.
- Left alone: locals typed as one SDK message type
  (`SDKAssistantMessage`), which are still messages.

Review round on commit 968b48e (2026-12-09):

- The fixture `queryMessage` is now `sdkMessage` and keeps the type
  `SDKMessage`: tests put its value in `sdkFrame` events and in
  `sessionAppended` events, and `SDKMessage` fits both. Its duplicate in
  agent-state.test.ts is deleted. event-hub.test.ts keeps a local
  `sdkMessage` (the hub's session, and a distinct `message.id` per
  assistant message, which the queue model reads); anomaly-bundle.test.ts
  keeps its local `sdkFrameEvent`, which takes a whole frame with no
  defaults because the test pins the bundle's summary of each field.
- src/core/agent-state/query-message.ts → frame-evidence.ts, with a file
  comment naming its responsibility.
- In five SDK test files a list of frames was named `events` (the
  capture's field and every destructuring of it): now `frames`, by text
  replacement, because rename.ts refuses a new name already used in the
  file.
- More parameters typed `Extract<SdkFrame, …>` → `frame`;
  `observed` → `askResult` in ask-user-question.test.ts.
- "Frame" keeps one meaning (decided by Anton). The transcript's record
  of a frame or entry is a placed node (glossary): `AssistantFrame` →
  `AssistantNode`, `UserFrame` → `UserNode`, `UserFrameElement` →
  `UserNodeElement`, `PlacedMessage` → `PlacedNode`,
  `messageAssistantFrame`/`messageUserFrame` →
  `assistantNodeOfFrame`/`userNodeOfFrame`,
  `Transcript.appendUserMessage` → `appendUserFrame`, and
  transcript-frames.ts → transcript-nodes.ts. `AssistantMessage` and
  `UserMessage` were rejected: "message" already means an API message
  here (`messageId`, `MessageStream`), one API message is several
  assistant nodes, and the SDK has `SDKAssistantMessage`.
  `FrameElements` keeps its name: it builds elements from frames.
- Variables named `observed` in four test files are renamed
  (`observations`, `askObservation`, `sinkAgentStates`, `observedModes`).
  At least 86 more declarations in the repo have a past-participle name;
  not swept here.

## Tensions

None open. Resolved in review round 2 (above): the harness's element
type, `ui_invalidate`, `command_lifecycle` as an input.

# ATTENTION LOG

1. **Catch.** The first fix recommended for defect 1 returned `[]` from
   the switch, silencing a wrong type; Anton asked why not the fix for
   the whole class. Covers: "Tell me about why you recommend returning
   `[]`". What would have caught it: the existing rule that a `default`
   belongs only on an open type, applied to the proposal; a reviewer
   lens, "does this fix the type or silence it?".
2. **Catch.** `CommandLifecycleMessage` lived in a test helper while
   product code kept the SDK's type. Covers: "seems like a process
   error". Fix: the three keepers (deterministic checks), this spec.
   Proposed beyond the spec: a line in the SDK-bump procedure that a
   frame or field the tests must declare locally is declared in product
   code.
3. **Catch.** The adjacency rule cited a spec, not a test. Covers: "I
   thought we had an sdk test that pins the assumption". Fix: criterion
   5. AGENTS.md already requires the test; a lint for "assumption comment
   names no tests/sdk file" is not obviously writable.
4. **Understanding.** "Shouldn't I have seen anomaly messages in the
   TUI?" The doc overclaimed for late subscribers and the live notice is
   wiped. Fix: the docs change and phase 3.
5. **Catch.** The first phase 3 proposal (notices survive for the whole
   attach, redrawn after the history) moved every notice to the bottom on
   each rebuild; the second option made them vanish. Covers the phase 3
   answers. What would have caught it: walking a proposal through two
   consecutive rebuilds before offering it.
6. **Decision.** Unknown frames become anomalies; full oracle audit; the
   spec's location; only anomalies survive; an unacknowledged list
   cleared on interaction. The auto-compact cost question could have been
   skipped by asking how the threshold is configured.
7. **Catch.** The spec put a whole unknown frame in the anomaly bundle.
   Covers: "why do we need to include the whole frame?". Bundles must be
   shareable; nothing said so where a writer would meet it. Fix: a comment
   at the bundle writer (src/core/protocol-server/anomaly-bundle.ts)
   stating that a bundle holds identities and metadata, never content
   (phase 1).
8. **Understanding.** Whether `sdkMessage`/`message` should become
   `sdkFrame`/`frame`. The naming rules answer it (a change of meaning is
   a rename; "frame" is the established word); the spec should have
   raised the rename itself.
9. **Decision.** `/tree` navigation and rewinds acknowledge; docs
   criteria 10 and 11; the EPIPE task goes under de59.
10. **Catch.** The overview's work log ended with a critical-review box,
    as write.md told every spec to; a review at the end of all phases has
    lost each phase's context. Fix, applied: write.md says an overview's
    work log has no such box and each phase ends with its own review.
11. **Decision.** The `sdkFrame`/`frame` rename is its own task after 6a
    and phase 1 (tg f2505723); widening the bundle's event summaries is a
    follow-up doc, not a task; the phase 3 dependency on step 6a stays
    outside the task graph, managed by Anton.
12. **Decision.** Phase 1 start: no phase spec; one full live run;
    `reportUnknownFrame`. On flood protection Anton changed the
    recommendation (report once per class) to one bundle per class with a
    notice for every occurrence: a frequent anomaly must stay loud. The
    recommendation optimised for quiet and missed what the notice is for.
13. **Understanding.** "What exactly is in these command_lifecycle
    messages? Why does the CLI produce them?" The spec declared the frame
    without saying what it means or whether it deserves display. Fix:
    docs/claude-agent-sdk.md now describes the frame; the work log records
    why the transcript does not show it.
14. **Catch.** The live run hung for two hours on one failed check and
    nobody looked. Covers: "2-hour limit!? What the fuck happened?" Two
    causes: a test's cleanup did not close its Query, and the agent
    started a long run in the background without checking on it. Fix,
    applied: the harness closes what it started. Proposed: the agent
    states the expected duration when it starts a live run and checks at
    that mark.
15. **Catch.** The daemon dropped unknown frames, so `sdkMessage` events
    were no longer the whole SDK stream. Covers the TDC at daemon.ts.
    What would have caught it: asking of the type design what each
    consumer of the event stream may assume about it.
16. **Understanding.** "Remind me how exactly the undeclared types are
    causing the crashes"; "why only the system type?". The agent's own
    recommendation (accept unknown subtypes silently) contradicted the
    defect the phase fixes; it was withdrawn on checking the switch.
    The comment at `knownSdkFrame` now gives the reason.
17. **Decision.** `command_lifecycle` and `ui_invalidate` each led to a
    follow-up doc (queue cancel; mods UI). An undeclared frame is a
    capability hint: the SDK-bump skill could say to ask "what is this
    for?" when one is declared.
18. **Catch.** Small ones the reviewer lens "is there a shared helper or
    an established name?" covers: a local `stringField`, `events` for an
    `EventHub`, an alias type and a one-line predicate left behind.
19. **Catch.** The reason for the separate `unknownSdkFrame` kind lived
    only in this spec. Covers: "does anything in living code or docs make
    it clear…". The global rule exists (a decision is recorded with its
    reason, where the next reader looks); a reviewer lens: "which living
    file states this decision's reason?".
20. **Catch.** Names in SDK tests: `session` for a Query, `message` for a
    frame, adjectives (`resumed`, `appended`, `failed`) for lists. The
    retyping pass changed types and left the names; a change of meaning
    is a rename.
21. **Decision.** Wide tables are exempt from formatting; rule in
    docs/AGENTS.md.

- 2026-12-09 (during the SDK 0.3.337 bump): an `unknown-frame` anomaly
  for `system/permission_check_status` reached Anton in the TUI. He asked
  why the SDK leaves frames undeclared and how to find the others, and
  decided: triage the 44 undeclared subtypes before the next release (tg
  88c05bf2); suppress unknown-frame notices for ordinary users (phase 3,
  above).
