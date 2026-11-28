# Step 6: the transcript on resolved nodes (overview)

Status: overview spec of step 6 of
[elements-as-data.md](../elements-as-data.md), written 2026-11-30 from
the derisk with Anton (that file's IMPLEMENTATION IDEAS, "Step 6
derisk") and the approved usage sketch
[step-6.sketch.ts](step-6.sketch.ts). Step 6 lands in two phases, each
with its own phase spec beside this one, written when the phase starts:
[step-6a.md](step-6a.md) (the resolution buffer) and step-6b.md (the
transcript formatter). This overview records the decisions so far; the
phase specs settle the rest.

# SPEC

## Problem

`tail` and `prompt` emit from session entries alone (the stream merge
gives one code path for live and historical output; the file lags the
stream by a few hundred ms). `--type messages` renders them through
`MessageFormatter`, which was built for the SDK stream, so
`MessageProjector` (src/core/session/messages.ts) rebuilds SDK-shaped
`MessageRecord`s from entries for it. The reconstruction:

- drops whatever doesn't fit a message: every attachment, hence every
  hook output;
- keeps a second parsed form of an entry beside its elements, against
  step 5's success criterion 1 (an entry's only parsed form is its
  elements);
- shows nothing that only the live stream carries (an SDK `result`'s
  failure, a permission resolution), though the TUI shows it.

The TUI, meanwhile, keeps its own resolution machinery
(src/tui/session-models.ts, session-model.ts): it pairs each merge node
the fold resolves with the events observed under it. `tail` needs the
same pairing to render live events, and the merge (stream-merge.ts)
can't give it: it holds node ids and the streams they were seen on, never
payloads.

How it got here: `format messages` predates the stream merge. Then the
SDK message stream served nearly everything, and the session file was
read only when nothing else would do. The TUI took up the merge fully;
`format` did not, and got the projector instead. Splitting resolution
out of `SessionModel` for `format` was foreseen when `SessionModel` was
written, but recorded nowhere (Anton, 2026-12-01).

## Success criteria

1. **One resolution path.** A core `ResolutionBuffer` turns a
   subscription (seed, history, events with their states) into resolved
   nodes per session, in transcript order. The TUI and `tail` both use
   it. `SessionModels` and `SessionModel` shrink to the trees
   (`SessionTrees`).
2. **One transcript.** `TranscriptElements` (src/view) turns resolved
   nodes into elements for both the TUI's resolved part and `format
   transcript` (Anton, 2026-12-01); only the placement of elements
   differs per sink. `format transcript` (renamed from `format
   messages`, as `--type transcript` is from `--type messages`) renders
   resolved nodes through `entryElements` and the notice builders. The
   rule for which nodes render, and the twins rule, are the TUI's (shared
   functions, not copies).
3. **Two equalities hold** and are pinned by tests:
   - dormant output equals `tail --type entries --json | format
     transcript`;
   - live output equals `tail --type events --json | format transcript`
     from the attach on.
4. **The TUI's transcript banners are elements.** Each event-derived
   banner is a `NoticeElement` variant with a policy key, rendered in the
   TUI by `ElementComponent` and printed by `format transcript`.
5. **Deleted:** `MessageProjector`, `projectEntries`, `MessageRecord`,
   `ControlRecord`, `MessageFormatter`, `renderMessageBlocks`,
   `userTextBlocks`, `unjoinedResultLines`, the formatter's `isReplay`
   branches, `FormatInput`'s `messages` variant, `ControlElement`,
   `MessageControl` (with its view, policy key and `--show` name).
6. The parity captures (scripts/tui-parity/) are recaptured in each
   phase. Phase 1's visible TUI changes are the ones Phases lists.
7. `npm run ready` passes after each phase.
8. docs/session-views.md and docs/stream-merging.md describe the
   resolution buffer, resolved nodes and `format transcript`, in the
   phase that lands each.

## Type design

[step-6.sketch.ts](step-6.sketch.ts) is the single source of truth for
the types: `SessionHistory`, `ResolvedNode` (`HistoryResolvedNode |
SubscriptionResolvedNode`), `OnResolvedNode`, `ResolutionBuffer`,
`EntryElement`, `Element`, `NoticeElement` and its variants,
`TranscriptElements`,
`subscriptionEntry`, `isQuerySessionNode`, `eventElements` (added in
step-6a.md), `subscriptionNodeElements`,
`sdkMessageElements`, `TranscriptFormatter`, `UnsettledToolSlot`,
`closesBatch`, `SubscriptionWithHistory`, `subscribeWithHistory`,
`TailType`, and `tailType`. Rules the sketch's code doesn't show:

- **A resolved node** is a final position of a session's transcript. Its
  variants are the two phases of a subscription:
  - `history { entry }` is an entry of the history or of a replayed file.
    No `sessionEntry` event exists for it: that event's `leaf`,
    `lastAssistant` and `expectsSdkMessage` are computed by the daemon.
  - `subscription { id, events, state }` is a node the merge resolved,
    with every event observed under it. An event belongs to its first
    merge node (`eventNodes(event)[0]`), and a node gets at most one event per stream, so
    twins arrive together and the query twin is kept. `state` is the
    state of the step that resolved the node. A node pending in the seed
    has no events: the merge keeps ids, not payloads.
- **Twins render once, from the entry.** A history node renders its
  entry's elements. A subscription node with a `subscriptionEntry`
  renders that entry's elements; one without renders
  `subscriptionNodeElements`. Most event nodes render nothing: stream
  events, init, controls, queue events, shutdown, subagent frames.
  Twins the merge can't pair follow the same rule, because each is
  stamped and excluded from the other stream: a `controlApplied` and the
  `permission-mode` entry it causes. The entry renders; the
  `controlApplied` renders nothing.
- **Uuid-less entries enter the merge.** The hub stamps a `sessionEntry`
  whose entry has no uuid (`eventNodes`), on `session` only, so it
  resolves right behind its predecessors. Only history and file entries
  lack a stamp, and they resolve in file order anyway.
- **Element unions split.** `entryElements` returns `EntryElement[]`; the
  tree and entry rows take only `EntryElement`. `Element = EntryElement |
  NoticeElement` (plus `ControlElement` until 6b deletes it).
  `NoticeElement` is a union of variants, each `kind:
  "notice"` discriminated by `notice`, not a wrapper. The policy key is
  `{ kind: "notice", notice }`. The system banners (system-banner.ts)
  join as variants, one per banner.
- **Notices are element data, not events.** A notice carries what it
  shows: the asked call of a permission resolution, the subtype of a
  failed turn (from an SDK `result`). State-only events build no
  elements: `userMessageQueued`, `controlApplied`,
  `querySessionChanged`, `contextChanged`, `permissionRequested` and
  `shutdown`.

## Data flow

The TUI and `tail`, on a subscription:

1. The client subscribes and gets the seed state. Events start to
   arrive; each waits in `HeldLiveEvents` with the state it folded to.
2. The client fetches the history (`get-entries {payload: "full"}`). The
   response's `eventsBefore` says how many subscription events the
   entries already reflect; `HeldLiveEvents.stateAtCut` gives the state
   at that point. Together they make the `SessionHistory`.
3. The client constructs the `ResolutionBuffer`. The constructor calls
   `onResolvedNode` with a `history` node per entry, in file order.
4. The client passes every held event, then every live one, to
   `observe`. Each call reports the `subscription` nodes its step
   resolved, per session, in resolution order.
5. In `onResolvedNode`:
   - the TUI applies the node to `SessionTrees`; a query-session node
     then goes to `transcript.resolve`, or rebuilds the transcript when
     it holds a `contextChanged`;
   - `tail` passes each query-session node (`isQuerySessionNode`) to
     `TranscriptFormatter.push` and writes what it returns.

`format transcript`, on a file:

- entries JSONL: each entry is pushed as a `history` node;
- events JSONL (the seed, then events): the command folds each event
  with `nextAgentState` and feeds a `ResolutionBuffer` built with
  `emptyHistory(seed)`, then filters and pushes as `tail` does.

Each resolved node becomes elements in `TranscriptElements.push`, the
one stage the TUI's resolved part and `format transcript` share (one
pass per node):

1. The node's elements: a history node's entry, or a subscription node's
   `subscriptionEntry`, through `entryNodeElements`; otherwise
   `subscriptionNodeElements`.
2. `entryNodeElements` puts a `modelChanged` or `permissionModeChanged`
   notice before the entry's elements when the model or permission mode
   changes. `TranscriptElements` keeps the last of each as its state.

Each sink then places the elements its own way. `TranscriptFormatter`
levels them (`elementLevel`), holds tools until they settle, and makes
each shown element its own spaced block. The TUI's `Transcript` routes
them to its items (`placeElements`), as today.

## Decisions

- **The rename.** The command is `format transcript`, with `tail`/`prompt
  --type transcript` (it was `messages`). The output is a plain-text TUI
  transcript; it no longer formats SDK messages. `MessageFormatter`
  becomes `TranscriptFormatter`.
- **Live shows more than replay** (accepted, Anton 2026-11-25). Live,
  the transcript renders every resolved node: entries and the nodes no
  entry records (an SDK `result`, the daemon's stamped events). A replay
  shows only what the file records.
- **The resolution buffer is designed from its users.** They bring the
  seed state, the history, and then every subscription event with the
  state it folded to. The constructor reports the history's entries, so
  nothing live can precede the history. Each `observe` reports the nodes
  its step resolved. `pendingEvents(sessionId)` serves the TUI, which
  renders query frames when they arrive and redraws the unresolved tail
  on a rebuild (kept, Anton); the transcript formatter never calls it.
  Events that arrive while the history is in flight wait in
  `HeldLiveEvents`, which moves from src/tui to core.
- **The live leg follows the query session**, as the TUI does. Uuids
  already printed stay deduplicated across a rollover. `contextChanged`
  prints nothing, since the output is append-only.
- **Hold each tool until it settles** (option A). A tool settles once its
  result has arrived and an entry follows that is neither a result nor a
  hook output of an unsettled tool; that entry closes the batch.
  - Why this rule: PreToolUse output is written before its result,
    PostToolUse output after it (tests/sdk/hook-events/README.md, "The
    hook model"), and parallel calls' hook chains interleave.
  - A settled tool prints once, with its result and hook outputs, as in
    the TUI; the repeated call header goes.
  - `end()` prints unsettled tools as pending.
  - Cost: a slow call, or one awaiting a permission ask, shows only once
    the batch closes.
  - A held tool must not hide that the agent waits on the user (Anton,
    2026-12-01). A `permissionRequested` event builds a
    `permissionRequested` notice carrying the request, printed as one
    line that names the asked call. The held tool still prints once,
    with its result. No special case in the settle rule.
- **Results and hook outputs without an unsettled call** print as
  `entryElements` gives them: a `toolResult` (the tree's result row), or
  a `hookOutput` at its own level.
- **Controls come from entries, not from a fold.** The fold can't
  provide them:
  - a file replay has no seed state, and its entries lack the
    daemon-computed fields, so they can't go through `nextAgentState`;
  - the fold's `model` and `permissionMode` predict the next query
    rather than record the transcript.

  What the session file records (evidence: session 01f093c3, native
  CLI, switching from sonnet to opus; phase 1 pins it with an SDK test):
  - the model: each assistant entry's `message.model`. (An attachment of
    type `model` follows the switch and the first prompt; unused.)
  - the permission mode: a `permissionMode` field on each prompt's `user`
    entry, and a uuid-less `permission-mode` entry at every turn start,
    changed or not.

  So `TranscriptElements` builds a notice when the model or permission
  mode changes. It reads the mode from the prompt entry's
  `permissionMode` field, not from the `permission-mode` entry (Anton,
  2026-12-01: history must show mode changes). The prompt entry has a
  uuid, so it is in the history response (the daemon's tracker indexes
  entries by uuid) and on the TUI's display path; a uuid-less entry is
  in neither. The `permission-mode` entry itself stays `other`. Queued input
  is dropped from the transcript: the TUI shows it outside the
  transcript, and its text prints when it is dequeued.
- **Subagent activity is never printed by `format`** (Anton: even the TUI
  doesn't show it properly; docs/follow-ups/subagent-activity.md
  revisits it). Nesting it under its Agent call is infeasible: the
  activity arrives long after the call, and holding the call would stop
  the stream.
- **`--json` picks the type.** `prompt` and `tail` default `--type` to
  `transcript`, or to `entries` under `--json`. `--json --type
  transcript` is a usage error: `tailType` returns it and the command
  throws.
- **Thinking seconds** use `entryThinkingSeconds`, the parent rule the
  TUI and the tree use.
- **Spacing:** each shown element is its own block, spaced at collapsed
  and above (`spacedBlock`) and joined by `joinBlocks`. Both move from
  src/tui/components/spacing.ts to src/view/style/. Streamed output stays
  byte-equal to the whole, so the formatter tracks whether its output
  ends in a blank line.
- **Bookkeeping** (`other`, attachments) prints only where the policy
  shows it.

## Cost

- The buffer holds each unresolved event until its node resolves: the
  query tail past the last entry the file has settled, as `SessionModel`'s
  `queryMessages` holds it today. It holds no entries or trees.
- `TranscriptFormatter` holds unsettled tools for at most one batch, and
  a timestamp and tool-call map over the session (as `MessageFormatter`
  does).

## Non-goals

- Subagent activity in `format` (above).
- Moving the TUI's `Transcript` to the component pattern: it stays pi's
  component tree, mutated in place (src/tui mirrors pi).
  `TranscriptElements` is a step toward it: the transcript's content
  no longer lives in the TUI.
- Changing the tree, `format entries`, or `format events`, beyond
  narrowing to `EntryElement`.

## Phases

1. **6a: the resolution buffer** ([step-6a.md](step-6a.md)).
   - `ResolutionBuffer`, `SessionHistory`, `ResolvedNode`,
     `subscriptionEntry`, `isQuerySessionNode` and `HeldLiveEvents` in
     src/core/resolution-buffer/.
   - The TUI runs on the buffer: `SessionModels` and `SessionModel`
     shrink to `SessionTrees`.
   - The element unions split, and the TUI's event banners become
     `NoticeElement`s (`subscriptionNodeElements`, `sdkMessageElements`)
     with policy keys and an element view.
   - `TranscriptElements`, and the TUI's resolved part on it.
   - The SDK test that pins the session-file facts.
   - Visible TUI changes: the banners' look, a `permission requested`
     line, and a line when the model or permission mode changes (Anton:
     acceptable until the settings phase of presentation-policy.md lets
     the TUI and the CLI differ in policy).
   - Leaves `format`, `tail` and `prompt` as they are.
2. **6b: the transcript formatter** (step-6b.md, written when it starts).
   - `TranscriptFormatter` on `TranscriptElements`: settling and
     spacing.
   - The `format transcript` rename and the `--json` rule.
   - `tail` on `subscribe-with-history`
     (step-6a-subscribe-with-history.md), and `format transcript` over
     events JSONL. `tail` runs `runStream`, so it wants a `StreamHandler`
     adapter that owns the `ResolutionBuffer`, deferred from 6a (that
     spec's friction 1): it builds the buffer in `onSeed` from the seed
     and the history entries, and in `onEvent` calls the consumer's
     `onEvent`, then `observe(event, state)`, and returns the consumer's
     stop boolean; resolved nodes go to an `onResolvedNode` the consumer
     gives it. `tail` then drops `get-entries`,
     `requestWithEventCount` (its last user) and its own dedup. An
     events JSONL replay builds the buffer with no history entries.
   - The deletions in success criterion 5. `ControlElement` stays in
     `Element` until then: `format messages` builds it.

# IMPLEMENTATION IDEAS

The derisk record, the rejected alternatives and their reasons are in
elements-as-data.md, IMPLEMENTATION IDEAS, "Step 6 derisk"; the review
history of the sketch is in its ATTENTION LOG (entries 1–16).

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Derisk and usage sketch (elements-as-data.md, 2026-11-29/30);
      type design and phasing approved 2026-11-30.
- [ ] Phase 6a (step-6a.md): written 2026-11-30; reviewed and approved
      for implementation 2026-12-01 (its WORK LOG has the tasks). Next:
      read the spec skill's implement.md, then Task 1.
- [ ] Phase 6b (step-6b.md): write when 6a is done.
- [ ] Closing check of the overview, after both phases' own critical
      reviews (each phase spec has one): every success criterion here
      is met and names its test or deletion; this overview's decisions
      match what the phase specs did; the docs of criterion 8 are
      current; the attention logs are reviewed for process changes.

# ATTENTION LOG

The derisk's entries are elements-as-data.md's ATTENTION LOG 1–16 (one
home); entries from step 6's own reviews start here.

Review of 95b4643 (2026-12-01):

1. **Understanding: why `format` needs this at all.** The history
   (`format messages` predates the merge; the split of `SessionModel`
   was foreseen and never recorded) was in Anton's head only. Fix: now
   in Problem. Whether the repo needs decision records (docs/adr/)
   beside docs/specs (history) and docs/ (living) is Anton's follow-up
   (he reviews ~/git/mattpocock/skills).
2. **Catch: a diagram Anton couldn't read.** The Data flow box drawing
   had no reading order and mixed three flows. Fix: numbered prose.
   Process fix: the spec skill's write.md now asks for numbered steps
   (2026-12-01).
3. **Catch: a cost I recorded without its consequence.** "A tool
   awaiting a permission ask shows only once the batch closes" means a
   `tail` user can't see that the agent is blocked on them. I listed it
   as a cost in the derisk and didn't flag it. Fix: under discussion
   a `permissionRequested` notice (Decisions, "Hold each tool").
4. **Decision (open): one shared node-to-elements stage** for the TUI's
   resolved part and `format transcript`. Discussed in chat, per the
   parent log's entry 14. Decided: `TranscriptElements` is shared;
   placement stays per sink (append-only text holds a tool until it
   settles, the TUI mutates in place). The TUI showing model and
   permission-mode changes is accepted for now.
5. **Principle: every type is designed from its users**, not only the
   buffer. Repeats the parent log's entry 5. Fix: the CLAUDE.md bullet "Design each type by wishful
   thinking" (2026-12-01).
6. **Catch: one critical review for two phases.** Fix: each phase spec
   has its own; the overview has a closing check (WORK LOG).
