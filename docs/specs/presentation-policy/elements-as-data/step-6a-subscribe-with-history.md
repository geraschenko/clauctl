# Step 6a: subscribe with history, and the resolution buffer without a cut

> Phase spec under [step-6a-review.md](step-6a-review.md) (task 190b of
> the graph under cfa683f4). It replaces that file's decisions 2, 6 and 9
> and implements 3, 4, 7 and 10. Types and call sites:
> [step-6a-subscribe-with-history.sketch.ts](step-6a-subscribe-with-history.sketch.ts).

# SPEC

## Problem

A client that wants a session's transcript subscribes, then fetches the
entries with `get-entries`. The answer arrives some events into the
subscription, at a _cut_. Everything hard in the resolution buffer comes
from that cut:

- the client holds live events until the answer arrives
  (`HeldLiveEvents`, the TUI's hold-and-release loop, `releasedNotices`);
- the buffer takes two states (the seed and the state at the cut), counts
  events to find the cut, skips entry events before it, drops a
  `sessionFileChanged` before it, and retires nodes the history already
  reported;
- it reports every history entry as resolved, although an entry awaiting
  its query echo at the cut is not.

Anton's review of 6a (the `TDC:` comments in
src/core/resolution-buffer/) found the result too intricate to review.

## What we want

1. **A subscribe request that answers with the history entries.** The
   daemon captures the agent state and the tracked file's entries in one
   synchronous section, writes them as the response, and attaches the
   event sink. The cut is then the seed: no event precedes it.
2. **A resolution buffer built from the seed and its history entries.**
   It reports the entries resolved at the seed as `history` nodes and
   holds those still pending in the seed's merge.
3. **Three kinds of resolved node, by what the subscriber saw of the
   node:**
   - `history`: resolved before the subscription began. It is an entry
     and nothing else; no `sessionEntry` event is fabricated for it and
     it has no state.
   - `pendingAtSeed`: pending in the seed's merge, on either stream. The
     subscriber may have missed some of its events; the node holds its
     history entry, if it owns one, and the events that came after the
     seed.
   - `subscription`: first observed after the seed. The node holds every
     event of it.
4. **A node holds at most one event per stream** (`queryEvent`,
   `sessionEvent`). Which arrived first is not kept: a resolved node's
   events are simultaneous in the topological sort.
5. **The TUI attaches without holding events.** It builds the buffer in
   its constructor and draws the history there.
6. **Consumers treat `pendingAtSeed` and `subscription` nodes alike**,
   through `resolvedNodeEntry` and `resolvedNodeEvents`. The one
   exception is a `pendingAtSeed` node that holds nothing (friction 3).

In the protocol, "history entries" are the entries the tracked file held
at the subscribe. In the resolution buffer, a `history` node is one of
those whose node was resolved at the seed; the others resolve as
`pendingAtSeed` nodes.

## Success criteria

- Every `TDC:` comment in src/core/resolution-buffer/ is removed, each
  answered by the code or by this spec. The session-id typedef comment in
  tests/harness.ts stays for task 0455.
- The buffer has no `nodeIds`, no `{nodeId, event}` wrapper, no
  `historyUuids`, no event counter, no "resolved but never observed" and
  no "resolved behind N queued entries" check.
- `HeldLiveEvents`, `SessionHistory`, `emptyHistory`, `subscriptionEntry`,
  `reloadHistory`, `heldLiveEvents` and `releasedNotices` no longer exist.
- The TUI `TDC:` at the release loop ("the state modification here makes
  me queasy") is removed with the loop. The other TUI comments stay for
  task 6261.
- The 16 tests in
  src/tui/interactive-mode/interactive-mode.resolution.test.ts are
  rewritten to attach through seed and history entries. A test whose
  scenario needs events before the cut is restated with those events
  folded into the seed; the two about held events are deleted (nothing
  is held), and any other deletion is noted in the WORK LOG with why its
  scenario cannot occur. New buffer tests: an `expected` entry pending
  across a rescan, a `contextChanged` pending at the seed behind its
  boundary (reported as a `pendingAtSeed` node holding nothing), a query
  frame in the seed whose entry arrives as an event, a steer attachment
  in the seed ahead of its dequeue. A new mode test: the transcript
  shows the post-boundary path after that `contextChanged` resolves.
- `node scripts/tui-parity/capture.ts` shows the ten transcript scenarios
  unchanged.
- `npm run ready` passes.

## Examples

- **Attach to an idle agent.** Seed: nothing pending. Every history
  entry is a `history` node at construction; the transcript is drawn
  before the constructor returns.
- **Attach while an entry awaits its echo.** The file holds assistant
  entry 7, whose query frame has not arrived. Entries before 7 are
  `history` nodes. Entry 7 is held and draws nothing (as a live entry
  awaiting its echo draws nothing). The frame arrives: its arrival is
  drawn, then node 7 is reported as `pendingAtSeed { historyEntry: 7,
  queryEvent: the frame }` and the transcript resolves it as it resolves
  a live node.
- **Attach while a query frame awaits its entry.** The frame was
  delivered before the subscribe, so the client never sees it; its node
  pends in the seed. The entry arrives as a `sessionEntry` event and the
  node is reported as `pendingAtSeed { sessionEvent }`, with no
  `queryEvent`.
- **Attach while a `contextChanged` pends behind its boundary.** The
  boundary entry awaits its query echo; the `contextChanged` the daemon
  emitted behind it went out before the subscribe. The echo arrives: the
  boundary resolves as `pendingAtSeed { historyEntry, queryEvent }`, then
  the `contextChanged`'s node as `pendingAtSeed {}`. The TUI rebuilds
  the transcript from the trees (friction 3).

## Type design

The sketch is the source of truth. What its code does not show:

- **`subscribe-with-history` is a second request type**, not a flag on
  `subscribe`: the response shape differs, and other subscribers (`wait`,
  `prompt`, `inspect`) must not pay for the entries.
- **The daemon answers synchronously: no settle wait, no gate.**
  `get-entries` waits until the file has caught up with the query stream,
  so that its answer holds the entry of every frame the client has seen.
  The buffer does not need that: a frame whose entry is missing pends in
  the merge and its entry arrives as an event. The gate serializes
  requests against a set-context; a set-context appends to the file
  (`appendSessionEntries`) and never rewrites it, so the tracker's indexed
  ranges stay readable, and a synchronous capture sees tracker and state
  agree (A1). The handler captures the response data before it registers
  the attachment, so a failed read leaves nothing registered.
- **`ProtocolClient.subscribeWithHistory` shares `subscribe`'s
  single-use guard and fold**; the fold seeds from the response's
  `seed`.
- **The buffer's rules, complete:**
  1. Construction: every node in `pending(merge, "query")` or
     `pending(merge, "session")` of a seed session is marked pending at
     the seed. With `seed.fileSessionId` defined, each history entry
     whose owner node (`entryOwnerNode(entry)`: a steer attachment's
     `source_uuid`, else its uuid; `eventOwnerNode` of a `sessionEntry`
     is this) is in `pending(merge, "session")` of that session is held
     under that node; every other history entry is reported as a
     `history` node, in file order. Without a file session, nothing is
     reported.
  2. `observe` records the event under `eventOwnerNode(event)` on each
     session in `observedSessions(state, event)` whose `observedNodes`
     include that node. A reported node holds each of its events under
     the stream `eventStream(event)` names. The merge refuses a second
     observation of a node on one stream, so a node holds one event per
     stream and a node holding a history entry gets no session event.
  3. `observe` then reports each of the step's `resolvedNodes`: a node
     marked pending at the seed as `pendingAtSeed` (the mark is then
     removed), any other as `subscription`, with whatever is held and
     recorded under it (possibly nothing).
  4. Sessions the state drops lose their marks, pending events and held
     entries.
  5. A `sessionFileChanged` observed on a session first drops that
     session's held entries and recorded session events (marks and query
     events stay): the fold starts the session's merge over and the file
     re-emits every entry as an event (a same-file rescan).
- **Order:** every `history` node is reported at construction, before
  any other. `pendingAtSeed` and `subscription` nodes can interleave: a
  session-only node first observed after the seed can resolve while a
  query node pending at the seed still awaits a twin that is only
  `possible`.
- **The constructor takes the seed whole.** It reads every seed
  session's pending nodes and the file session id; the seed is the state
  the observed events continue from, as `observe`'s `state` is the state
  after each.
- **`resolvedNodeEntry` and `resolvedNodeEvents`** serve all three
  variants, so `TranscriptElements.push`, the session trees and
  `Transcript.resolve` take any `ResolvedNode` without switching. A
  consumer looking for one event kind reads the stream's field
  (`sessionEvent?.kind === "contextChanged"`).
- **`core/protocol-client` gains no dependency on
  `core/resolution-buffer`**: nothing beside the protocol client is
  needed (this withdraws the edge agreed on 2026-12-03).
- **Protocol version 6.** docs/protocol.md describes the new request.
- **`get-entries` and `requestWithEventCount` are unchanged**: `tail`
  uses them until 6b.

## Data flow

Attach:

1. The TUI sends `subscribe-with-history` with its attachment.
2. The daemon, in one synchronous section, reads `events.agentState`
   and the tracker's entries, writes the response line and attaches the
   event sink; then it registers the attachment.
3. The protocol client seeds its fold from the response's `seed` and resolves
   `{ seed, historyEntries, events }`.
4. `InteractiveMode`'s constructor builds the UI from the seed, then the
   buffer from `(seed, historyEntries)`. The buffer reports the `history`
   nodes; each goes to the session trees only.
5. The constructor calls `renderHistory`: the query session's display
   path from the trees, then the arrival rendering of
   `pendingEvents(querySessionId)` (empty at attach).

Live, per event:

1. The protocol client folds the event and queues `(event, state)`.
2. The pump hands the pair to `handleEvent`: state effects, prompt
   tracking, arrival rendering, then `resolutionBuffer.observe`.
3. The buffer reports the nodes the step resolved; each goes to the
   trees, and a query-session node to the transcript, which resolves its
   items. Two cases rebuild the transcript from the trees: a
   `contextChanged` session event, and a `pendingAtSeed` node holding
   nothing (friction 3).

## Cost

- **The daemon reads every entry of the session file and serializes it
  inside the subscribe section.** It is the read `get-entries {payload:
  "full"}` does today, moved into the section that also captures the
  state. A multi-megabyte session blocks the daemon's event loop for the
  read and the `JSON.stringify`, as it does today.
- **The client holds each pending-at-seed history entry** until its node
  resolves: normally a handful, for milliseconds.
- **Each `pendingAtSeed` node holding nothing redraws the TUI's
  transcript** (friction 3).
- **Protocol version 6 strands running version-5 daemons**: the client
  rejects a mismatched hello ("revive or re-spawn the agent"). Accepted
  (Anton, 2026-12-05).

## Frictions

1. **The consumer calls `observe(event, state)` itself.** A reader of
   `handleEvent` sees one line that must run for every event. Anton's
   objection to this in 6a was that a client had to fold and then
   observe; now the protocol client folds and delivers the pair, and the
   consumer passes it on. It stays (Anton, 2026-12-05): the TUI needs
   the buffer in hand anyway, for `pendingEvents` at every rebuild. A
   `StreamHandler` adapter that owns the buffer, for `runStream`
   consumers, is 6b's (step-6.md, "6b: the transcript formatter").
2. **The test harness folds.** `Harness.deliver` runs `nextAgentState`
   and then `observe`: it plays the protocol client (Anton, 2026-12-05).
   The alternative, driving buffer tests through a fake socket, tests
   the protocol client again in every buffer test.
3. **What the subscriber missed stays missed.** An event that went out
   before the subscribe is never delivered. When every event of a node
   was missed and the node owns no history entry, it resolves as a
   `pendingAtSeed` node holding nothing, and nothing says what it was.
   One such event matters to the transcript: a `contextChanged`, which
   moves the display path. The daemon emits it right behind the entry
   that completes a boundary; while that entry awaits its query echo,
   the `contextChanged` pends behind it. Seen on screen without a
   remedy: the boundary is appended under the pre-compaction path.
   - _Remedy (Anton, 2026-12-05):_ the TUI rebuilds the transcript from
     the trees on a `pendingAtSeed` node holding nothing. The trees take
     the path from the entries, so the rebuild is right whatever was
     missed. The code comment at the rebuild gives this reason.
   - The rebuild also runs for nodes that were not a `contextChanged`:
     on a mid-turn attach, each twin-less query event behind a frame
     awaiting its entry. Accepted (Anton, 2026-12-05): a handful of
     redundant rebuilds right after such an attach.
4. Removed (Anton, 2026-12-06): `pendingEvents` is in arrival order.
   This friction accepted an order grouped by node. The caller has a
   stream of events and asks which have not become resolved nodes yet,
   so it expects the stream's order.

## Edge cases

- **A set-context in progress at subscribe:** answered at once; the
  context change's events follow.
- **Attach during a scan cannot happen:** the daemon's `open` emits
  `sessionFileChanged`, drains the file and emits `scanComplete` in one
  synchronous segment.
- **Attach while the query session is not the file session** (a switch
  awaiting its file): the history entries are the file session's, the
  TUI draws the query session's (empty) tree, and the switch's events
  fill it. A mode test covers it.
- **Entries whose boundary awaits its anchor** (`awaitingAnchors`) are
  served as they are; the trees place them as they do live.
- **No tracked file yet:** `historyEntries` is empty.
- **The socket closes before the response:** `subscribeWithHistory`
  rejects, as `subscribe` does. There is no "history fetch failed"
  banner any more: an attach either has its history entries or fails.
- **A same-file rescan after the seed** re-emits every entry; each
  resolves as a `subscription` node again, as today. Held entries are
  dropped at its `sessionFileChanged` (rule 5) and come again as events;
  their nodes still resolve as `pendingAtSeed`, then holding the event.
- **A steer attachment held at the seed** is reported under the steered
  prompt's node, with that prompt's dequeue as `queryEvent`. Its own
  node, when it pended at the seed too, then resolves as a
  `pendingAtSeed` node holding nothing: a rebuild that changes nothing.
- **A uuid-less entry pending at the seed** is not among the history
  entries (the daemon serves uuid-bearing entries only); its node
  resolves as a `pendingAtSeed` node holding nothing.

## Non-goals

- `tail`'s attach (subscribe, `get-entries`, its own dedup): 6b.
- A `runStream` adapter (friction 1).
- The remaining TUI and transcript `TDC:` comments (task 6261) and
  branded ids (task 0455).
- Setting up knip (it would have flagged a caller-less export such as
  the withdrawn `isQuerySessionNode`): its own task.

# IMPLEMENTATION IDEAS

- **Assumption A1: at every synchronous point the tracker's entries are
  exactly those the hub's state has observed for the file session.**
  Read in src/core/protocol-server/tracked-session-log.ts: the tracker is
  replaced and `sessionFileChanged` emitted in one synchronous segment,
  and each pushed line's events are emitted in a synchronous loop. Pin it
  with a protocol-server test: one subscriber attached from the start
  folds every event and collects the uuid-bearing `sessionEntry` uuids;
  a second subscribes with history at several points of a scripted
  file, and its history entries equal the first's collected set at that
  point. (The merge forgets resolved ids, so the state alone cannot say
  which entries it has seen.)
- `subscribeConnection` (sketch) is the body of today's `subscribe` case
  with the response data as a parameter.
- Pending storage: per session, the pending events as one list in
  arrival order; reporting a node takes its events out of the list.
  Beside it, per session, the held history entries by owner node and
  the set of nodes marked pending at the seed.
- Buffer tests: tests/cut.test.ts loses every case about events before
  the cut; new cases cover held entries (reported in order, with and
  without a query event, behind a pending predecessor, dropped with
  their session).
- The mode tests' `mount` helper passes history entries to the constructor in
  place of resolving a deferred `get-entries`.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Task 1: protocol: `subscribe-with-history`, version 6, the daemon
      handler, the A1 test, docs/protocol.md
- [x] Task 2: `ProtocolClient.subscribeWithHistory` with tests
- [x] Task 3: resolved-node types and the buffer, with its tests
- [x] Task 4: consumers (`TranscriptElements`, notice builders, session
      trees and their tests/behind-buffer and node-contents, transcript)
      on `resolvedNodeEntry` / `resolvedNodeEvents`
- [x] Task 5: the TUI attach: run-interactive, `InteractiveMode`, the
      mode tests and tests/mount.ts (also serves the permission tests);
      delete `HeldLiveEvents` and its test
- [x] Task 6: docs/session-views.md, docs/stream-merging.md,
      docs/architecture.md; step-6a-review.md decisions 2, 6, 9 amended
- [x] Task 7: parity capture, `npm run ready`
- [x] Critical review (spec skill's review.md)

- 2026-12-04: derisk in chat. The first type sketch kept the cut and put
  a `SubscriptionWithHistory` class beside the protocol client; Anton
  asked what `runStream` and "subscribe includes the history" would look
  like, which led to the protocol change and removed the cut.

- 2026-12-04: critique by a fresh-context reviewer, which folded
  fixtures through the real fold. Adopted: rule 5 (a rescan starts the
  session's merge over, so "a held entry stays held" was false), holding
  under the entry's owner node (steer attachments), the rebuild on
  `pendingAtSeed` (a `contextChanged` pending at the seed is never
  delivered), no gate (set-context appends), the restated A1 test, the
  missed test files, "attach during a scan" (cannot happen). Not adopted:
  keeping the settle wait to avoid `pendingAtSeed`. `settled` waits only
  for query-side nodes (`sessionSettled`, selectors.ts), so an entry
  awaiting its echo still pends at a settled seed.
- 2026-12-05, Anton's decisions (chat and the `TDC:` comments of commits
  986261b7 and 907962fc), all applied to the SPEC section and the
  sketch; the comments are removed:
  1. Synchronous answer, no settle wait, no gate: approved.
  2. `pendingAtSeed` means any node pending in the seed's merge, on
     either stream, shaped `{ id, historyEntry?, queryEvent?,
     sessionEvent?, state }`. Consumers treat it like a `subscription`
     node. (His "redraw on any non-history node" meant this, not a
     redraw per node.)
  3. The TUI rebuilds the transcript only on a `pendingAtSeed` node with
     no history entry and no event, with a code comment giving the
     reason (a missed `contextChanged`).
  4. Names: `subscribe-with-history` and `historyEntries` in the
     protocol, and these two files renamed. A `history` node keeps the
     narrower meaning (resolved at the seed).
  5. `resolvedNodeEntry` over all three variants stands in for his
     suggested `liveEntry` (accepted).
  6. Order: only "every `history` node first" is stated; his analysis
     shows a `subscription` node can precede a `pendingAtSeed` node when
     the pending twins are only `possible`.
  7. `isQuerySessionNode` is deleted (no caller). Setting up knip is a
     separate task: reference
     /home/anton/git/geraschenko/task-graph/packages/tg-tui/package.json.
     In tg as 56187ef3.
  8. The buffer's constructor keeps `seed` whole (accepted: explicit
     parts would be the buffer's own derivation).
  9. The consumer calls `observe` itself; the harness folds; the third
     variant is desirable, not a friction; version 6 stranding v5
     daemons is fine.
  10. The `runStream` adapter is deferred to 6b and documented in
      step-6.md, "6b: the transcript formatter".
- 2026-12-05, **the rebuild fires on a mid-turn attach** (probed with
  the real fold: after `assistantQuery(1), streamEvent(2),
  streamEvent(3)` with no entry yet, `pending(merge, "query")` holds all
  three nodes, so each twin-less query event behind a frame awaiting its
  entry resolves as a `pendingAtSeed` node holding nothing). Anton:
  those rebuilds are acceptable (a handful, only on a mid-turn attach);
  the rule stays as approved, no `seedStreams` field.
- 2026-12-05: Anton approved implementation, skipping the stubs-only
  step (the sketch covers it). The knip task is in tg: 56187ef3, under
  de59.

- 2026-12-05, Tasks 1 and 2 done. `subscribeConnection` registers the
  attachment after the sink attaches (registration emits no event, so
  the order is unobservable except on a failed capture). The A1 test
  ("subscribe-with-history answers the entries the seed has observed",
  request-handlers.test.ts) subscribes from inside each log event's
  delivery, so it also pins the point between two entries of one drain.
  The protocol client keeps `subscribeRequest: { id, seedOf }` so the
  dispatcher seeds the fold at the response line for either request.

- 2026-12-05, product code of Tasks 3–5 written and type-checks; the
  tests are NOT yet rewritten (failing to compile: resolution-buffer
  tests/{harness,queue.test,resolution.test,resolved-node.test,cut.test},
  interactive-mode tests/mount.ts and the resolution tests,
  session-trees tests/{behind-buffer.test,fixtures},
  transcript{,-notices}.test, transcript-elements.test). Done:
  resolved-node.ts, resolution-buffer.ts, `entryOwnerNode`
  (protocol/agent-event.ts), session-trees, notice builders
  (`subscriptionNodeNotices` renamed `nodeEventNotices`, over any
  resolved node), `TranscriptElements.push`, transcript.ts,
  interactive-mode.ts (buffer built in the constructor,
  `isUnidentifiedNode`), run-interactive.ts; held-live-events deleted.
  Remaining after the tests: docs (Task 6), parity capture and
  `npm run ready` (Task 7), critical review, tg close of 190b.

- 2026-12-05, Task 3 done: buffer tests rewritten (tests/harness.ts with
  `deliver`, `seedNode`, `resolvedNode`; tests/history.test.ts replaces
  cut.test.ts; resolved-node.test.ts rewritten; 31 pass). Deleted with
  their checks: "a node never recorded … onInvalid" and "an entry
  resolved while an earlier entry still pends" (resolution.test.ts).
  Not written: a test of a held entry dropped with its session, and of
  the two `onInvalid` cases of rule 2 (the fold refuses a repeated id
  first, so they need a fabricated state). Still failing to compile:
  interactive-mode tests/mount.ts, session-trees
  tests/{behind-buffer.test,fixtures}, transcript{,-notices}.test,
  transcript-elements.test.

- 2026-12-05, Tasks 4-7 done. Mode tests: `mount(seed, historyEntries,
  options)` and `attachModeUnderTest(t, seed, historyEntries)` (no
  defaults, step-6a-review.md decision 22); `ScriptedHistory` and the
  client stub's `requestWithEventCount` are gone. Deleted: the two
  held-events tests. Restated, because there is no replay phase to wait
  for: the permission tests "an ask in the attach seed shows the dialog
  at attach" and "an ask arriving after attach shows its dialog at once"
  (was "…during history replay shows once the replay ends"). New mode
  tests: "a contextChanged pending at the seed, never delivered…"
  (fails with the `isUnidentifiedNode` rebuild disabled) and "attach
  while the query session awaits its file…". `subscriptionNodeOf` lives
  in src/core/resolution-buffer/resolved-node-fixtures.ts
  (src/test-support may not import core/agent-state: a folder cycle).
  Docs: architecture.md, session-views.md, stream-merging.md;
  step-6a-review.md decisions 2, 6, 9 amended. Parity: the ten
  scenarios' clauctl renderings (`.txt` and `.ansi`) are byte-identical
  to those of an export of HEAD (the out/ directory is git-ignored, so
  the baseline was captured from `git archive HEAD`). `npm run ready`
  passes.

- 2026-12-05, critical review by a fresh-context sub-agent (diff base
  HEAD a25861c). It folded nine more scenarios through the real fold
  and found no correctness bug. Adjudication:
  - Fixed: `NodeEvents` is one exported interface the two variants
    extend, with one `nodeEventList` (the buffer had a mapped type and a
    copy of the list function). Renames: `nodesPendingAtSeed`,
    `heldHistoryEntries`, `nodeEvents` (the buffer's `PendingNodes`);
    `PendingSubscribeRequest`; `captureResponseData` (a thunk, where the
    sketch has the noun `responseData`); harness builders
    `pendingAtSeedNode` / `subscriptionNode` beside `historyNode`;
    `subscriptionResolvedNode` (resolved-node-fixtures.ts; throws on two
    events of one stream); the mode tests' `feed` is `deliver`, as in
    the harnesses. `openSubscription` takes only the two subscribe
    requests and is generic over its response data.
    `nodeEventNotices` is inlined at its one call site
    (`TranscriptElements.push`). The constructor marks the seed's
    pending nodes in one pass and holds an entry whose owner node is
    among them (an entry in the history was observed on `session`, so an
    unresolved owner pends there). Stale comments about a replay phase
    removed; the `isUnidentifiedNode` comment also names content held
    under another node (a steer attachment's own node).
  - Fixed, tests: "…attaches the event sink…" emits before the
    handler's promise settles, pinning that no await separates the
    response from the sink. New buffer tests (history.test.ts): a
    uuid-less entry pending at the seed, a held entry dropped with its
    session, and the three `onInvalid` cases.
  - Fixed, docs: docs/protocol.md names `subscribe-with-history` as the
    file read that does not wait for settlement; docs/session-views.md
    lists it among what the daemon serves by range.
  - Stands: a same-file rescan can leave a `nodesPendingAtSeed` mark of
    a session-only node that is never reported (the merge forgets the
    node unresolved). Harmless and bounded by the seed's pending count;
    the field's doc says so. Not done: clearing marks at the rescan,
    which would make re-emitted entries `subscription` nodes and change
    the approved edge case.
  - Stands: no mode test of its own for "attach while an entry awaits
    its echo"; the `contextChanged` mode test passes through it.
  - Left for task 6261: one rebuild per step rather than one per
    unidentified node (a flag consumed after `observe`), and a name for
    `renderHistory` that does not reuse "history".

- 2026-12-06: the two `onInvalid` checks of rule 2 ("observed twice on
  a stream", "observed on session beside its history entry") and their
  test are deleted (Anton agreed). The merge refuses both observations
  before the buffer sees them, so the checks re-asserted a merge
  guarantee. Rule 2 above now says so.

- 2026-12-06: Anton's review of the implementation (commit ebde4130)
  is worked in
  [step-6a-subscribe-with-history-cleanup.md](step-6a-subscribe-with-history-cleanup.md).
  The `core/protocol-client` to `core/session` edge under Tensions is
  rejected there; "owns two history entries" is kept.

## Tensions

- `entryOwnerNode` returns `UUID | undefined`, not the sketch's `UUID`:
  a uuid-less entry has no node of its own (its event's stamp is the
  node), and the function takes any `SessionEntry`. Forced (total
  function); `eventNodes` now calls it.
- `TranscriptElements.push` keeps today's rule (an entry's node gives
  the entry's notices; only an entry-less node gives its events'
  notices), where the sketch's body computed both. No behaviour change
  intended by the spec, so the old rule stands.
- `subscribe` answers `SubscribeResponse { seed }`, not the bare
  `AgentState` the approved sketch kept, and
  `SubscribeWithHistoryResponse` extends it (Anton, 2026-12-06, cleanup
  task 2). Reason: one seed location for both requests, so neither the
  daemon's `subscribeConnection` nor the client needs a union or an
  `unknown`. The sketch is updated. Protocol version stays 6: no build
  shipped 6 with the old shape.
- `SessionEntry` is exported type-only from the `core/protocol` barrel
  and the protocol client imports it from there (Anton, 2026-12-06).
  Reason: a `core/protocol-client` to `core/session` edge would read as
  the client touching session files, and it only ever talks protocol.
- "owns two history entries" is an `onInvalid` the spec's rule 1 does
  not state: history that contradicts the seed's merge (two entries
  owned by one pending node). The node keeps the later entry. Tested.

# ATTENTION LOG

1. **Catch: an uncited reference** (chat, 2026-12-04: "What is 'decision
   6'?"). I named a numbered decision without its document. Fix: cite the
   file and section on first use in a message; candidate line for the
   user-communication rules at the closing attention review.
2. **Decision: `history` means resolved before the cut; a third variant
   for entries pending then** (chat, 2026-12-04). I had proposed
   reporting them as late `history` nodes. An agent could have raised it
   as a question: the proposal changed what an approved word meant.
3. **Decision: subscribe includes the entries** (chat, 2026-12-04: "Isn't
   subscription-with-history just an example of runStream…"). My design
   took the two-request attach as given and built a layer to hide its
   cut. Anton's wishful-thinking question removed the cut. Proposed fix
   for the spec skill's derisk: "when a design manages a seam between two
   requests, first ask whether one request can replace both".
4. **Understanding: the constructor took a client and returned a `pump`
   nobody interacts with** (chat, 2026-12-04). The code was confusing:
   capability passed where data would do. Gone with the redesign.
5. **Understanding: "entries" against "history"** (TDC, 907962fc: "I
   don't understand your reason"). I read his decision on the `history`
   variant as a rule about the word everywhere; he meant the variant
   only. The docs were unclear: the spec used one word for the
   protocol's entries and the buffer's variant without saying they
   differ. Fixed by the paragraph closing "What we want".
6. **Understanding: "redraw on any non-history node"** (chat, then TDC,
   907962fc: "I misunderstood"). My question about `pendingAtSeed`
   rebuilds did not say what a rebuild is or why an event-less node
   needs one, so his answer addressed a different question. Resolved
   once the mechanism was spelled out (emission against resolution of
   `contextChanged`). An agent can catch this: state the mechanism with
   the question.
7. **Catch: a function without a caller, and a state passed for nodes
   that have none** (TDC, 986261b7, on `isQuerySessionNode`). I kept it
   as "final barrel shape" for 6b. Fix proposed by Anton: knip, as its
   own task. Until then: an export the current design does not call
   needs a named future caller in an approved spec.
8. **Decision: `pendingAtSeed` covers nodes pending on either stream**
   (TDC, 986261b7, on the third example). I had defined the variant by
   what the buffer holds (an entry) rather than by what the subscriber
   knows (the node pended at the seed). Same lesson as entry 2: name the
   variant for its meaning to the consumer.
9. **Decision: keep `seed` whole; `resolvedNodeEntry` over `liveEntry`;
   the ordering invariant weakened** (TDC, 907962fc; accepted in chat).
   Design discussion that an agent's analysis settled; no process fix.
