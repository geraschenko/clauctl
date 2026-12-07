# Step 6a review: decisions

> Decisions from Anton's review of step 6a (commit 5f9280b0, `TDC:`
> comments in the tree; chat of 2026-12-02/03). Spec:
> [step-6a.md](step-6a.md). Progress and ordering live in the task graph
> under cfa683f4; this file records what was decided and why. Each task
> removes the `TDC:` comments it addresses.

## Tool calls and permission resolutions

1. **`permissionResolved` carries `toolName`.** The AskUserQuestion skip
   (its answer already shows in the tool) needed the tool's name and
   looked it up at the consumer, through three sources nothing kept in
   agreement: `SessionTree.toolCalls`, the transcript's frames,
   `askedCalls`. With the name on the event, `askedCalls`, the TUI's
   `callOf` and the `callOf` parameters of the notice builders go. Two
   owners remain, one per source: entries (`TranscriptElements`) and
   frames (`FrameElements`), for results and hook outputs only.

## Resolution buffer

Root cause of the review's confusion: the buffer kept its own copy of
what the merge knows and re-derived fold decisions from the state.

2. **The consumer calls `observe(event, state)` itself. Nothing sits
   between the protocol client and the buffer.**
   - The protocol client keeps the fold and hands out each event with
     its state. Running the same `nextAgentState` on daemon and client
     is what keeps clients current.
   - The consumer passes both to the buffer. The test harnesses play the
     protocol client (`deliver`).
   - Amended by
     [step-6a-subscribe-with-history.md](step-6a-subscribe-with-history.md).
     The first decision was a subscription-with-history layer in
     src/core/protocol-client that owned the hold, the fetch and the
     buffer. That layer existed to manage a cut between two requests.
     The `subscribe-with-history` request removes the cut, so the layer
     has nothing to own.
   - Rejected: the buffer folding in `observe(event)`. That would be a
     second owner of the fold.
3. **No `nodeIds` set.** The merge's `nodes` already is the set of
   pending nodes. The "resolved but never observed" check goes with it.
4. **Pending events are plain `AgentEvent`s**, found by the node they
   belong to (decision 8); no `{nodeId, event}` wrapper.
5. **The fold step publishes the nodes it observed**, as it publishes
   `resolved`. The fold can refuse an observation (unannounced session, a
   session without state, a merge error) and said so only as an anomaly;
   the buffer inferred it from `seenOn`.
6. **History entries are reported at construction only when resolved at
   the seed.** `subscribe-with-history` answers the seed and the entries
   it has observed in one synchronous section, so the seed's merge says
   which history entries still pend; those are held and reported with
   their nodes, as `pendingAtSeed` nodes (any node pending in the seed's
   merge, on either stream). `historyUuids` and the silent retirement
   go. The constructor takes `(seed, historyEntries, …)`. Amended by
   step-6a-subscribe-with-history.md: the first decision had a cut after
   the seed and a snapshot in place of the seed.
7. **The "resolved behind N queued entries" check goes**: it re-asserted
   the merge's ordering guarantee.
8. **The node an event belongs to is a protocol fact** (a steer's
   `queued_command` attachment is the entry of the prompt it steered),
   stated by a named function beside `eventNodes` in agent-event.ts, not
   by a comment inside the buffer.
9. **`SessionHistory` is deleted, with `eventsBefore`.** The buffer
   takes `historyEntries: readonly SessionEntry[]`, the `historyEntries`
   of `SubscribeWithHistoryResponse`. Amended by
   step-6a-subscribe-with-history.md: the first decision renamed them
   `SessionSnapshot` / `numEventsBefore`.
10. **A subscription node holds `{ queryEvent?, sessionEvent? }`**, not
    `events[]`: a node id is unique within each stream, so a node has at
    most one event per stream. Which arrived first is not kept: a
    resolved node's two events are simultaneous in the topological sort.

## Notices

11. **A rebuild recovers exactly the notices session entries carry**;
    notices only SDK messages carry are lost on rebuild (a context change
    is like closing the session and reopening at a new tip). Failed turns
    and refusals are in the entries (Anton).
12. **Notices are not clipped to one line**; expanded by default (they
    are rare, multi-line ones rarer).
13. **`--show notice:<unknown>` is a usage error.**
14. **The conversation preset omits thinking and notices.**
15. **notice-elements.ts becomes notice-builders.ts**; its functions are
    `eventNotices`, `sdkMessageNotices`, `subscriptionNodeNotices`.
16. **`TranscriptElements.push` returns notices and entry elements
    apart**; the transcript no longer splits them by filtering.

## Types and names

17. **Branded id types** (`SessionId`, `NodeId`, `EntryUuid`), not plain
    aliases: Anton prefers explicit typing; the casts are compile-time
    only.
18. **Renames are allowed** where an approved type-design name breaks the
    naming rules or a rename improves readability.
19. **`AgentEventRecord` is deleted** (no user).

## Tests

20. **Shared fixtures live in src/test-support, or in a `*-fixtures.ts`
    module beside the types they build**; each `Harness` stays private to
    its directory. The `userEntry` / `assistantEntry` copies across test
    files fold into them. src/test-support imports nothing from src: core's
    tests import it, so a fixture there that imported core would close a
    folder cycle (`no-folder-cycles`, which has no exemption for a folder
    on the path).
21. **A `tests/` directory is imported only by test code**: the
    `*.test.ts` files of its parent directory and files inside it
    (dependency-cruiser rule).
22. **Harnesses take no default arguments**; no one-letter names (`h`,
    `q`); `statesAfter` becomes `stateAfter`; session-trees.test.ts
    becomes a directory split by category.

## Working the tasks

Tasks: `tg get --from cfa6 --renderdag`. Starting one: set it
`inProgress` (`tg update` reads a JSON array of operations on stdin) and record `"agent": {"clauctl": "ee66", "cursor": <leaf>}`
in its payload (cursor: `clauctl tail -t ee66 --type events --json
--timeout 0 | jq '.snapshot.sessions.[].treeLeaf.entryId'`). Finishing one:
close it with a report, add what should persist to the WORK LOG below,
and ask Anton for a rewind to the point before the task started (its
recorded cursor), offering to send the summary as the next message, on
its own (Anton carries whole messages across a rewind, so a summary
inside a larger report is less ergonomic to take): the next task then starts as
if this one had completed by itself with a report, without its tool calls in
context. How full the context is does not decide this. A report describes the
change, never the git state (which Anton changes in review). Notes on tg itself
go to ~/git/geraschenko/task-graph/docs/specs/tg-cli/feedback-ee66.md.

## WORK LOG

- 2026-12-03: decisions recorded, ten tasks created. Nothing implemented.
- 2026-12-03, d9ea (decisions 1, 19): `permissionResolved` carries
  `toolName` (the broker keeps it with the pending ask). Deleted:
  `askedCalls`, the TUI's `callOf`, the `callOf` parameters of the notice
  builders, the notice's unread `call` field (it carries `toolName`),
  `AgentEventRecord`. `SessionTree.toolCalls` stays: the tree selector
  reads it. Interrupt indication: docs/follow-ups/interrupt-sent-indication.md.
  `npm run ready` has one red test, policy.test.ts "notices: … conversation
  keeps only model and permission-mode changes": the review commit removed
  the preset's notice lines (decision 14); task 889f updates the test.
- 2026-12-03, 889f (decisions 12-16): notice-elements.ts is
  notice-builders.ts (`eventNotices`, `sdkMessageNotices`,
  `subscriptionNodeNotices`). `noticeLines` takes the level and renders
  through `plainTextView` (wrapped at expanded, first lines at collapsed,
  cut at one-line); the default source has `notice:*` expanded, the
  conversation preset no notice rule. `NOTICE_NAMES` (element.ts) lists
  the names; `--show notice:<unknown>` is a usage error naming them and
  the `--show` help lists them. `TranscriptElements.push` returns
  `NodeElements { notices, entryElements }`. Consequences of "expanded":
  in the TUI a notice is a spaced block (a blank line around it, as every
  collapsed or expanded element; spacing.ts), and
  `permission requested: …` still caps the call's arguments at 200
  characters (the dialog shows the call). Parity: the 10 transcript
  scenarios unchanged; dialog scenarios `bash-plain` and `write`
  recaptured live, differing by the wrapped notice and its blank line.
  The `permissionResolution` notice is renamed `permissionResolved`
  (parallel to `permissionRequested`, and the event's name). Not
  renamed: `releasedNotices` (goes with the hold-and-release loop in
  190b/6261); `frameCallOf` (Anton: the `Of` suffix marks a lookup
  valued in `ToolCall`s, as `callOf` and `levelOf` do).
  Accepted (Anton): the blank lines around a notice in the TUI, and the
  200-character cap on a requested call's arguments.

- 2026-12-03, 7b13 (decisions 5, 8): `SessionState.observedNodes` lists
  the nodes of the event just folded that the merge took on the event's
  stream; `observeEvent` sets it (`observeOn` returns `mergeRejected`),
  so a rescan's re-observations are not in it, and `nextAgentState`
  clears it with `resolvedNodes` (renamed from `resolved`: a noun,
  parallel to `observedNodes`). `eventOwnerNode(event)` (agent-event.ts)
  is the node an event is content of and carries the steer reasoning.
  The buffer's `record` reads both: its `seenOn` inference and five TDCs
  are gone; the rest of the buffer is 190b's. `mergeRejected` is on
  `StreamObservation`, not `Observation`: an exclusion and a rescan
  return an `Observation` and make no single observation to reject.
- 4b89 (decisions 20-21): three fixture modules, each test-only by
  depcruise's `test-only-code` and out of the build:
  - src/core/session/entry-fixtures.ts: `userEntry`, `nonHumanUserEntry`,
    `assistantEntry` (uuid, text, parent) and `boundaryEntry`, for tests
    that choose uuids and texts;
  - src/core/tree/chained-entry-fixtures.ts (main's
    session-entry-fixtures.ts, renamed): fresh uuids chained by parent
    and session, for tests of the file's structure;
  - src/core/agent-state/agent-event-fixtures.ts: the events of the buffer
    harness (numbered ids, `announcedA`, `fileOpenA`). eslint's barrel
    rule lets tests import agent-state's `*-fixtures.ts` past the barrel.
    Sixteen test files lost their copies. `assistantEntry` takes an
    optional `{ model, usage }` for tests that read them
    (transcript-notices.test.ts, interactive-mode.resolution.test.ts, the
    tracer test of session-tracker.test.ts). Still local, because the shape
    differs: transcript.test.ts (ids that are not uuids, content blocks, a
    stop reason) and entry-row.test.ts (no uuid). agent-state.test.ts's
    helper builds an event and is now `assistantEntryEvent`. Not folded:
    `entryEvent` in session-trees.test.ts (161c splits that file),
    `queryMessage` / `sdkMessage` in agent-state.test.ts, and the
    readable-prefix `uuid(n)` shared by format/tree.test.ts and
    entry-predicates.test.ts.
    Three depcruise rules (`tests-directory-not-from-…`) keep a `tests/`
    directory to its own files and the `*.test.ts` files beside it; each
    was seen firing on a planted import.
- 2026-12-06, 6261 (the TUI resolution path): interactive mode updates
  the transcript once per event. `onResolvedNode` applies each node
  to the session trees and keeps those the event resolved in the session the transcript shows;
  `updateTranscript(event, newlyResolvedNodes)` then takes exactly one
  of four cases (a scan window opens; the event is inside one; a rebuild
  for `scanComplete` or a node that `movesDisplayPath`; else
  `transcript.resolve` per node). An event rebuilds at most once.
  `renderHistory` is `drawTranscript`; `isUnidentifiedNode` is folded
  into `movesDisplayPath`. Answer to "how can `scanning` be true once
  subscription nodes arrive": a rescan or a rollover opens a scan window
  during the subscription. In the transcript, `resolve` takes only
  nodes resolved after the seed, and `appendResolvedEntry(entry)` draws
  an entry that never pended, so no caller builds a `history` node to
  draw one. `pushEntry(entry)` returns a `PushedEntry { entry, notices,
  elements }`, which `placeEntryElements` and `replaceItem` take whole:
  the entry no longer travels beside its node or its elements, and the
  name says it records. `TranscriptElements.pushEntry` is public for
  it. `uuid` in `resolve` is `nodeId` (the typedef is 0455's).
  `firstItem` is `firstNodeItem`: a node's items share its key (an
  assistant item with its tool items, several notices). `resolve`
  rebuilds whenever the node had items, because the move shifts the
  boundary between the parts; before, an entry the transcript does not
  show (`isMeta`) left the boundary stale. The harness class in
  behind-buffer.test.ts stays: it plays the protocol client, which owns
  the fold by decision 2.

## Follow-ups (not in this review's tasks)

- A visible "interrupt sent" indication until the interrupt resolves:
  docs/follow-ups/interrupt-sent-indication.md.
- Reconsider stubs-first now that usage sketches exist (spec skill; needs
  Anton's approval).
- 2026-12-03, 21e2 (decision 11): notices by source, pinned by
  tests/sdk/notice-sources.test.ts and real session files:

  | notice                                                              | event or frame                     | entry                                                                                                             | after a rebuild                      |
  | ------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
  | modelChanged, permissionModeChanged                                 | none                               | assistant `message.model`, user `permissionMode`                                                                  | kept                                 |
  | informational                                                       | `system/informational` frame       | `system/informational` entry with the frame's uuid for a prompt a hook blocked; none for a hook's `systemMessage` | kept where the entry exists          |
  | modelRefusal                                                        | `system/model_refusal_*` frame     | `system/model_refusal_*` entry (real files; uuid sharing unverified)                                              | kept                                 |
  | turnFailed                                                          | `result` of an error subtype       | none                                                                                                              | lost                                 |
  | (API error)                                                         | `result` `success` with `is_error` | the synthetic assistant entry's text                                                                              | kept, as the entry's text; no notice |
  | notification                                                        | `system/notification` frame        | none                                                                                                              | lost                                 |
  | conversationReset                                                   | `conversation_reset` frame         | none                                                                                                              | lost                                 |
  | compacting, permissionRequested, permissionResolved, trackerAnomaly | daemon events                      | none                                                                                                              | lost                                 |

  `entryNotices` (notice-builders.ts) builds informational and
  modelRefusal from the entry; `TranscriptElements` adds them to
  `NodeElements.notices`. Frames still give both notices (a
  `systemMessage` frame has no entry; the live notice needs no file
  round-trip); in the TUI the entry's notices replace those drawn under
  its uuid (`Transcript.resolve`). `turnFailed` no longer covers an API
  error (it read "turn failed: success" above the entry's "API Error: …"
  text). Found: the classification table calls `system/informational`
  session-only, yet the blocked prompt's frame shares the entry's uuid
  (fixed in task 524c). `releasedNotices` stays
  for tasks 190b and 6261: it carries event-only notices across the
  attach release, which is not a rebuild.
- 524c (after the rebase onto main; main's three-valued
  `twinExpectation` made it possible): `system/informational` is a
  `possible` twin on both streams (`systemTwinExpectation`,
  stream-classification.ts), so a blocked prompt's frame and entry
  resolve as one node, and a `systemMessage` frame with no entry is a
  tolerated skip. `sessionSettled` ignores query nodes in
  `skipTolerated`: the file may never owe them. Cost, accepted: such a
  frame and the query nodes behind it (the turn's `result`) pend until
  the next entry. Refusals (`system/model_refusal_*`) are `expected` on both
  streams: Anton is confident frame and entry share a uuid, and rejected
  provoking a refusal to pin it; a head-mismatch anomaly would disprove
  it.
- 2026-12-03, 161c (decision 22): no harness or helper takes a default:
  `new Harness(seed, history)` in the buffer tests and the session-trees
  buffer tests, `subscriptionNode` / `entryNode` take their state, the
  mode tests' `mountModeUnderTest(t, seed)` / `attachModeUnderTest(t,
  seed)` take the seed. `statesAfter` is `stateAfter(seed, events)` in
  agent-event-fixtures.ts (both buffer harnesses use it). session-trees.ts
  moved to src/tui/session-trees/ so its tests sit in `tests/` beside it:
  `trees`, `node-contents`, `sessions`, `behind-buffer`, with
  `fixtures.ts`; they use the shared event fixtures (always
  `entryEvent(entry, "none")` spelled out). Renames: `h` → `harness`,
  `Reported` → `ReportedNode` (`harness.reportedNodes`), `Attached` →
  `ModeUnderTest`, `q` → `liveQuery` in the two SDK tests, and the
  adjective and bare-kind names in the tests 6a added. Kept: `n` (the
  fixture files' header defines it), `t` (node:test's context),
  `Deferred`. Left for their tasks: the harness `feed` and the harness
  class in behind-buffer.test.ts (190b), the session-id typedef (0455).
  Anton's decisions: the older `q` query variables in tests/sdk and scripts
  are renamed too (`liveQuery`; `interruptedQuery`, `resumedQuery`,
  `failedQuery` in synthetic-assistant.test.ts), and the session-trees
  directory stays.
- 2026-12-05, 190b (decisions 2-4, 6, 7, 9, 10): done by the redesign
  in [step-6a-subscribe-with-history.md](step-6a-subscribe-with-history.md);
  decisions 2, 6 and 9 above are amended to it. A `subscribe-with-history`
  request answers the seed and the history entries it has observed, so
  there is no cut, no subscription-with-history layer and no
  `SessionSnapshot`; nodes pending at the seed are `pendingAtSeed`
  resolved nodes. The TUI's `reloadHistory`, `heldLiveEvents` and
  `releasedNotices` are gone. Its review left two items for 6261 (one
  rebuild per step; a name for `renderHistory`) and three open points
  under that spec's Tensions.
- 2026-12-06, 0455 (decision 17): branded ids in `src/core/uuid.ts`.
  `NodeId` is a branded `UUID`; `EntryUuid` is a subtype of `NodeId`
  (every entry uuid is a merge node id, so it needs no conversion there);
  `SessionId` is a separate brand and becomes a node only through
  `sessionNode` (Anton chose the subtype shape over three disjoint brands,
  which would add a call wherever an entry's uuid is used as a node). An
  event's stamp is a `NodeId`: `eventUuid` defines an event's identity as
  its last node. Every cast to a brand is in uuid.ts: `parse…` (text
  matching `UUID_PATTERN`), `new…` (fresh), `sdkEntryUuid` /
  `sdkSessionId` (SDK and session-file fields, trusted, not validated),
  `sessionNode`, `sessionIds` (keys of `AgentState.sessions`). Tests
  brand through `src/core/uuid-fixtures.ts` (`entryUuidN`, `sessionIdN`,
  `stampN`, `testEntryUuid`, `testSessionId`); it sits in core, not
  test-support, because test-support imports nothing from src. Keyed by
  `NodeId`, because they are looked up by a resolved node's id: the
  buffer's held history entries and the transcript's items. The registry
  record's `sessionId` is a `SessionId`; the daemon rejects a `resume`
  option that is not a uuid. `core/uuid.ts` is a DAG edge of
  agent-state, resolution-buffer, session, registry and loader-oracle.
  Not done: `query-message.ts` re-brands `eventUuid(event)` (a `NodeId`)
  as the `pendingLeaf` entry uuid through `sdkEntryUuid`; parameters
  named `uuid` in observe-on.ts hold node ids. The live SDK tests were
  not rerun.
- 2026-12-06, 0455 second round (Anton's review of the first, commit
  9a33821): "uuid" leaves our names, because the id types hide that an id
  is a uuid.
  - Names: `EntryUuid` → `EntryId`; `sdkEntryUuid` / `sdkSessionId` →
    `asEntryId` / `asSessionId` ("sdk" wrongly suggested a second kind of
    entry or session; `as…` brands a value Claude Code produced without
    validating, `parse…` validates text from elsewhere); `sessionNode` →
    `sessionStartNodeId` (it names one node, and is the only way a session
    id becomes a node id); `sessionIds` → `sessionIdKeys` (the old name
    took the name callers want for a local); `eventUuid` → `eventNodeId`
    (not `eventId`, which reads as an `EventId`); a parameter or local
    holding a `NodeId` is `nodeId`. Files: `src/core/ids.ts`,
    `src/core/id-fixtures.ts`.
  - Kept: names the SDK or the session file defines (`entry.uuid`,
    `parentUuid`, `anchorUuid`, `preservedUuids`, compact metadata's
    `uuids`), names about a uuid's text form, user-facing wording, CLI
    options and the `"uuids"` payload selector.
  - Wire fields renamed (no protocol version bump: the last bump is
    unreleased): the event stamp `nodeId`, `userMessageDequeued.entryIds`,
    `queuedMessages[].entryId`, `entryIds` on the set-context and
    get-entries requests and the get-entries response, and the
    set-context response's `boundaryEntryId`, `summaryEntryId` and
    `completionEntryIds` (was `added`).
  - Not renamed: `TreeNodeRef.uuid`. It is on the wire as `leaf`,
    `treeLeaf` and `rewindTo`, and jq recipes outside this repo read
    `.treeLeaf.uuid` (the task process in this file among them). Anton
    decides.
  - Raw data says `UUID`: a cast describing a session-file line or an SDK
    message uses `UUID` (`appendedEntryToSdkMessage`, `compactBoundaryOf`),
    and `asEntryId` takes a `UUID`, so SDK fields typed `string`
    (`source_uuid`, `user_message_uuid`) say `as UUID` at the call.
  - Enforcement: an ESLint `no-restricted-syntax` rule rejects a cast or a
    type guard to a brand outside ids.ts and id-fixtures.ts. Product code
    may not cast to a shape that mentions a brand either; tests may, to
    read a response or an entry back in one cast.
  - `leafEntryId(message)` replaces `isLeafEligible`, so `pendingLeaf` is
    the message's own id and no longer a re-branded `eventNodeId`.
  - The mechanical part is listed in `step-6a-review.renames.txt`;
    `scripts/code-transformation/rename.ts` now also renames functions,
    types and properties.
  - Left: locals named `node`, `id` or `owner` that hold a `NodeId` (only
    those named "uuid" and rescan-session's `node` were renamed); the
    live SDK tests were not rerun.
- 0455, third round (Anton's review of the second). It supersedes two
  points of the second-round entry: `TreeNodeRef.uuid` and the looser
  lint rule in tests.
  - `TreeNodeRef.uuid` → `entryId`, on the wire too (`leaf`, `treeLeaf`,
    `rewindTo`, and the snapshot `format tree` reads). Reason: consistent
    naming; the only readers of `.treeLeaf.uuid` were docs in this repo.
    Finished specs still say `uuid`; they are history.
  - The brand-cast lint rule is the same in tests as in product code.
    There was no reason for the exemption beyond the cost of rewriting the
    casts. Tests now read a boundary back through `compactBoundaryOf`, a
    response as `SetContextResponse`, a queued command's source through
    `queuedCommandSourceEntryId`, and raw metadata as `UUID`.
  - `sessionEntryIds` → `entryIds`, `fetchSessionEntryIds` →
    `fetchEntryIds`. "session" came from the mechanical rename of
    `sessionUuids` and distinguished nothing: every entry id belongs to
    the session.
  - `queuedCommandSourceEntryId` uses `parseEntryId`. `source_uuid`
    arrives as `unknown`, so `asEntryId` needed an `as UUID` cast that
    claimed the format; `parseEntryId` checks it.
  - `ControlRecord.uuid` keeps its name: control records are interleaved
    with SDK-shaped message records in one JSONL stream, and a reader
    finds every line's id under one key.
  - ESLint `no-useless-rename` is on. `object-shorthand` covers object
    literals only, so `{ entryId: entryId }` in a destructuring pattern
    passed; five such patterns are fixed.
- 0455, fourth round: test ids are uuid-shaped everywhere. Reason: a
  file mixing `"u1"` with real uuids hides which values the code under
  test may treat as ids. Tests take ids from `entryIdN` / `sessionIdN`;
  helpers that took an id as `string` now take the branded type, which
  also removed the `"u1" as never` casts.
  - `src/tui/transcript/transcript.test.ts` keeps its short labels as
    keys of one `ENTRY_ID` table (`ENTRY_ID.u1`), because the tests'
    comments name entries by those labels.
  - Left as they are: the generic stream-merge and resolution-buffer
    tests (their id type is a parameter), `session_id: ""` in the live
    SDK tests (the value the SDK expects on an input message), and
    `viaBoundary: "nope"` (an invalid id under test).
- 2026-12-07, ca40 (in progress): the attention-log review is written,
  as entries 3–16 of step-6a.md's ATTENTION LOG. It was reconstructed
  from the `TDC:` comments of the pre-squash review commits (reachable
  from 199f26f). The process fixes it proposes wait for Anton's
  approval. Still to do: step-6b.md and the closing check of the
  overview.
- 2026-12-07, ca40, the attention review and retrospective are done.
  What came of them:
  - `short-names.ts` exits 1 on a finding and is part of `npm run ready`.
  - docs/AGENTS.md says which kind of doc owns which question. No ADR
    directory: nothing sends a reader to one, so when a spec closes, each
    decision that still holds moves with its reason to a code comment or
    the top-level doc for that part.
  - The spec skill (~/git/geraschenko/skills/spec/) is restructured into
    five phases with one file each, gains the Types and Prose lenses, and
    drops the stub step. Its README.md records the reasons.
  - A participle-name lint is a follow-up to derisk:
    ~/git/geraschenko/skills/docs/follow-ups/participle-name-lint.md.
  - Anton runs the three live SDK files the id renames touched.
  - ca40 stays open as the parent of three tasks: the glossary, the
    error-driven rename tool, and step-6b.md with the closing check.
- 2026-12-07, 8431, `scripts/code-transformation/rename-property-uses.ts`
  finishes a property rename after the declaration is renamed by hand: it
  rewrites the uses the type checker rejects.
  - It rewrites a use only where the type there has the new name. The
    throwaway script of task 0455 rewrote every rejected use, which would
    also rewrite a use that was wrong before the rename.
  - `{ old }` becomes `{ new: old }`. The local keeps its name because it
    is a separate symbol, and rename.ts already checks a local rename
    against its scope. The script prints the rename.ts lines for them.
  - Demonstrated on `queuedMessages[].entryId` -> `scratchId`, then
    restored: 15 uses in 11 files rewritten, no other `entryId` touched,
    one object literal without an expected type left to fix by hand.
- 2026-12-08, a9ad, `docs/glossary.md` and the first glossary pass over
  the repo. The record is `docs/specs/glossary/overview.md`; the open
  findings are the ledger `docs/specs/glossary/findings.md`, worked
  through under its own task (ed57, under de59), not under step 6.
- 2026-12-08, ca40 closed. Every review task of 6a is closed, and the
  attention-log review and the retrospective are done. Writing
  `step-6b.md` and the closing check of the overview are task f386,
  which Anton moved to sit directly under cfa6. Not done: the live SDK
  tests the id renames touched (`api-context`, `clear-session`,
  `queued-batches`) were not rerun; Anton runs them.
