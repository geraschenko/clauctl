# Glossary lookup: protocol, agent state, stream-merge additions

Checked against the working tree on 2026-12-08. Every clause in a draft
entry was read in the code named beside it. Clauses I could not verify
are listed under the entry, not written into it.

## Draft entries

### Protocol

Mechanism: `protocol.md`.

**clauctl protocol**:
The newline-delimited JSON interface a daemon serves on its agent's
`socket` (`ProtocolRequest`, `ProtocolResponse`, `AgentEvent`, in
`src/core/protocol/`). It has two channels, the **request channel** and
the **event channel**.
_Avoid_: the socket (for the interface), socket protocol, stable local protocols

**Request channel**:
The request–reply half of the **clauctl protocol**: a `ProtocolRequestRecord`
carries an `id` and gets one `ProtocolResponse` with that `id`, written
only to the connection that sent it.
_Avoid_: request surface

**Event channel**:
The publish–subscribe half of the **clauctl protocol**: the `{ event }`
lines a connection receives after it sent `subscribe` or
`subscribe-with-history`, one per **event**, in the order the
**`EventHub`** emitted them.
_Avoid_: event stream, live stream, raw event stream, the stream (alone)

Note: "event stream" is the heading of `protocol.md` and has 19 uses. It
is the stronger candidate for the term. See "Needs a decision".

**SDK passthrough**:
A request that maps to one method of the SDK's `Query`: an
`SdkControlMutation`, which emits `controlApplied` on success, or an
`SdkControlRead` (`src/core/protocol-server/sdk-passthrough.ts`).
_Avoid_: SDK control command, SDK control mutation (for the whole set), control surface

**Conversation operation**:
A request that is neither a subscribe nor an **SDK passthrough**:
`prompt`, `interrupt`, `permission-response`, `get-entries`,
`get-context`, `set-context`. It needs daemon logic that no `Query`
method gives.

Could not verify from a living doc that `permission-response` belongs
here: `protocol.md` omits it. The code has it in `ProtocolRequest` and
outside both passthrough unions.

**Daemon bookkeeping event**:
An **event** that is neither a **frame** (`sdkMessage`) nor an **entry**
(`sessionEntry`): a fact the daemon adds because the SDK does not report
it. The kinds are the other members of `AgentEvent`.
_Avoid_: daemon-made event, queue event, the follower's marks, echo

**Stamp**:
An id the **`EventHub`** assigns where the SDK or the file gives none. It
has two uses. An event stamp is the `nodeId` of an **event** whose payload
carries no uuid (`Unstamped`, `EventHub.emit`); it is that event's
**node**. A prompt stamp is the `uuid` the hub sets on a prompt's
`SDKUserMessage` before it hands the prompt to the SDK
(`EventHub.deliverUserMessage`); the CLI files the prompt's **entry**
under it.
_Avoid_: stamp (for a tracker fact copied onto a `sessionEntry` event)

**Stamped event**:
An **event** whose **node** is an event **stamp**. It is excluded from the
other **stream** (`twinOnOther` answers `none`), so it resolves right
behind its stream predecessors.

**Cursor**:
The `EntryId` a client passes as `since` to `get-entries`, or `--since`
to `tail`: the request answers with the **canonical entries** after it
(`SessionTracker.entryIdsAfter`, `CanonicalEntryFilter`). Formatted
message output ends with a `[cursor: <uuid>]` line naming the last entry
shown.
_Avoid_: cursor (for a tree builder's index into its upstream's nodes)

### Agent state

Mechanism: `protocol.md`, "`AgentState`".

**The fold**:
The function `nextAgentState(state, event)`
(`src/core/agent-state/next-agent-state.ts`). The daemon and every
subscriber apply it to the same **events**, so they hold the same
`AgentState`. One application is a **fold step**.
_Avoid_: state fold, protocol event folding, reducer

**`AgentState`**:
The fold's output and a wire type (`src/core/protocol/agent-state.ts`):
what one agent is doing now. It holds the **activity**, the settings the
next query will use, `queuedMessages`, tasks, pending permission asks,
and one **`SessionState`** per session.
_Avoid_: fold state, snapshot (for the type; a **seed** is one value of it)

**`SessionState`**:
The fold's view of one session, held in `AgentState.sessions` under its
session id (`src/core/protocol/session-state.ts`): the merge of its two
**streams** (`merge`), its **tree leaf** and **pending leaf**, the
boundaries awaiting an **anchor**, and what the last **fold step**
observed and resolved.
_Avoid_: per-file model, file session, file (as a name for a `SessionState`)

**Activity**:
`AgentState.activity` (`AgentActivity`): what the main agent's turn loop
is doing, derived by **the fold** because the SDK reports no idle
status. Its values follow.

**`idle`** (activity):
No turn is running and no querying prompt is queued. It is the initial
value, and the value after a `result` when no querying prompt remains in
`queuedMessages`.

**`pending`** (activity):
A turn is predicted and no frame has confirmed it yet: a querying prompt
was queued while `idle`, or a `result` arrived with a querying prompt
still queued. It is unrelated to **pending** in the merge.
_Avoid_: queued, waiting

**`working`** (activity):
A top-level assistant **frame** has arrived since the last `result`, and
the agent is not `compacting`.

**`compacting`** (activity):
The daemon sent a `/compact` (`compactSent`) and its `result` has not
arrived.

Could not verify what activity a native automatic compaction gives: the
fold sets `compacting` only at `compactSent`.

**`EventHub`**:
The daemon object that turns every occurrence into an ordered **event**
(`src/core/protocol-server/event-hub.ts`). In one synchronous step it
folds the event into its `AgentState`, writes it to every subscriber,
and wakes settle waiters. It also **stamps** events and prompts and
reports **anomalies**.
_Avoid_: the hub (in docs, without a first full mention), broadcaster

### Stream merge (additions)

Mechanism: `stream-merging.md`.

**Classification**:
The decision, for one **frame** or **entry**, of whether the other
**stream** carries its **twin**: a `TwinExpectation`, from
`expectsSessionTwin` for a frame and `expectsSdkTwin` for an entry
(`src/core/agent-state/stream-classification.ts`). The classification
table in `stream-merging.md` is the same decision as prose.
_Avoid_: class decision, entry class (for the decision)

**Class**:
A row of the classification table: a kind of frame or entry, labelled
`type/subtype` in anomaly details (`classOf`).

**Shared class**:
A **class** both **streams** carry under one uuid: its **classification**
is `expected`.
_Avoid_: shared item, shared entry

**One-sided class**:
A **class** only one **stream** carries: its **classification** is
`none`, and the fold **excludes** its nodes from the other stream.
_Avoid_: session-only (except for a class that only `session` carries)

**Exclusion**:
The fold's promise to the merge that a **node** will never appear on one
**stream** (`excludeFrom`, `MergeNode.excludedFrom`). An excluded node
does not wait for that stream, so it resolves as soon as its
predecessors do.
_Avoid_: excluded (for a context-tree entry the loader drops)

**Scan exclusion**:
The state of a **tracked file** whose scan has not yet met a node the
`query` stream reported (`SessionState.scanExcluded`). While it holds,
every entry is excluded from `query`. It ends at the first such entry or
at `scanComplete`.

**Skip**:
A **stream** skips a **node** when the node resolves without that stream
having shown it and without an **exclusion** from it: a successor
arrived there first (`Resolved`, in `src/core/stream-merge.ts`).
_Avoid_: passed, moved past, missed

**Skip-tolerated node**:
A pending **node** whose **classification** was `possible`
(`SessionState.skipTolerated`). The other stream may **skip** it without
an **anomaly**, and the file does not owe it.

**Owed**:
The file owes a **node** when the node is pending on `query`, is not
excluded from `session`, is not **skip-tolerated**, and is not the
session's start node (`sessionSettled`). A session is **settled** when
the file owes nothing and no boundary awaits its **anchor**.

**Settlement**:
The wait for the session the transcript shows to be **settled**
(`EventHub.whenSettled`, bounded by `SETTLE_TIMEOUT_MS`). `get-entries`,
`get-context` and `set-context` wait for it before they read the file.
_Avoid_: catching up, sync

**Anomaly**:
An observation that the daemon's model of the CLI says cannot happen
(`TrackerAnomaly`). The **`EventHub`** reports each one as a
`trackerAnomaly` event and writes a **diagnostic bundle**. None is
fatal. Its kinds follow.
_Avoid_: tracker error, merge error (for any anomaly)

**`merge-error`** (anomaly):
The merge refused an observation for a reason other than an exclusion:
a node observed on a stream that already passed it (the merge's
`order-violation`), an event with no session to observe it on, or a
frame whose `session_id` was not announced.
_Avoid_: order-violation (as an anomaly kind)

**`classification`** (anomaly):
The classification was wrong for a node: a stream carried a node that
was excluded from it.

**`head-mismatch`** (anomaly):
A node resolved although a stream that should have carried it **skipped**
it, and the skip was not tolerated (`applyMergeStep`).

Could not verify what "head" refers to. No code or living doc says.

**`awaiting-anchor`** (anomaly):
More than one boundary awaits its **anchor**, or an entry written from a
boundary through its anchor does not parent on the entry before it
(`anchorChainStep`).

**`malformed-line`** (anomaly):
A line of the tracked file is not a valid entry.

**`follower-failure`** (anomaly):
The **file follower** stopped: the file was truncated or replaced, a
read failed, or a callback threw. It triggers a **rescan**.

**Diagnostic bundle**:
The file `<agent directory>/anomaly-<timestamp>.json` written for one
**anomaly** (`AnomalyRecorder.write`): the anomaly, every `SessionState`
the failing fold started from, the last 50 events as identities, the CLI
version and both session ids. The `trackerAnomaly` event names it in
`bundlePath`.
_Avoid_: anomaly bundle, anomaly report (for the file)

**Anchor**:
The entry a compact boundary's `preservedMessages.anchorUuid` names: the
entry the boundary's preserved entries are relinked under
(`parentOfPreserved`, `src/core/tree/relink.ts`). It is the summary
entry written right after the boundary, or the boundary itself when
there is none. A boundary awaits its anchor until that entry is in the
file (`SessionState.awaitingAnchors`).
_Avoid_: summary (for the anchor in general)

**Canonical entry**:
The first occurrence of a uuid in a session file, or any entry without
a uuid (`CanonicalEntryFilter`, `SessionTracker.push`). A later line
with the same uuid is dropped: the first occurrence gives both position
and content. This rule is **first-wins**.
_Avoid_: first-occurrence-wins, deduplicated entry

**`SessionTracker`**:
The daemon's view of one session file
(`src/core/protocol-server/session-tracker.ts`): an index from each
**canonical entry's** id to its byte range and **classification**, and
the rolling full tree and **context tree**. It keeps no payloads. It
turns each line pushed into it into a `sessionEntry` event.
_Avoid_: resident view, resident index, resident file view, the index

**File follower**:
The object that reads the **tracked file** as it grows and delivers each
parsed line (`SessionLogFollower`, `src/core/session/entry-stream.ts`).
_Avoid_: log follower, entry stream, file stream

**Scan**:
The file follower's first read of a file: every line the file held when
it was opened (`SessionLogFollower.start`). Its events form the **scan
window**. The startup scan is the scan of the seed session's file when
the daemon starts.
_Avoid_: replay, reload

**Switch**:
The replacement of the **file follower** and the **`SessionTracker`**
with a pair on another session's file (`TrackedSessionLog`), announced
by `sessionFileChanged`. It happens after the `query` stream shows
activity on a session that is not the **tracked file**.
_Avoid_: rollover (for the follower's move), session switch

**Rescan**:
A **switch** to the same session id after a **`follower-failure`**. Its
`sessionFileChanged` carries a `nodeId`.
_Avoid_: same-file switch, restart

**Request gate**:
The readers-writer lock (`RwGate`) that serializes a **switch** and
`set-context`, which take it exclusively, against requests that use the
`Query` or read the tracked file, which take it shared.
_Avoid_: writer gate, the gate (in docs, alone)

### Leaf (three concepts)

**Tree leaf**:
The **context tree's** leaf for one file: where the next turn attaches
(`ContextTree.leaf`, `SessionState.treeLeaf`, `sessionEntry.leaf`, the
`leaf` of a `get-entries` response). It is null before any entry and
after a boundary that preserves nothing.
_Avoid_: context-tree leaf, current-leaf pointer, the daemon's leaf

**Pending leaf**:
The node of the last **leaf-eligible** `query` observation that is still
**pending** (`SessionState.pendingLeaf`); null once it resolves.

**Leaf**:
Where the next turn attaches, as a subscriber knows it before the file
does: the **pending leaf** if there is one, else the **tree leaf**
(`leaf` in `src/core/agent-state/selectors.ts`).
_Avoid_: context leaf, current leaf, transcript leaf, tip (for this value)

**Leaf-eligible**:
A `query` observation is leaf-eligible when the entry it predicts is a
row of the tree: a top-level `user` or `assistant` **frame**
(`leafEntryId`), or the dequeue of a turn or an append
(`withQueueDrained`).

### Leave out or defer

- **settled prefix**: not a protocol term. It is a loader-oracle term
  with a different meaning of "settled". Draft for the trees area:
  **Settled prefix**: a prefix of a session file's entries in which no
  tool call awaits its result and no boundary awaits its **anchor**
  (`settledPrefixLengths`, `src/loader-oracle/context-check.ts`). See
  "Needs a decision".
- **`TrackedSessionLog`**: not in my list and in no living doc. It owns
  the follower and tracker pair, the startup scan and the switch. An
  entry may be wanted; I used it in **Switch**.

## Lookup notes

"Extra steps" counts files opened or searches run after the first place.

<!-- dprint-ignore -->
| term                        | first place tried                                 | found there?         | extra steps           | where it is                                                                                                                   | code and docs agree?                                                                                                                                                             |
| --------------------------- | ------------------------------------------------- | -------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| clauctl protocol            | `docs/protocol.md`, "What the protocol is"        | yes                  | 1                     | `src/core/protocol/messages.ts` header; `version.ts`                                                                          | No: `architecture.md:54` says version 1, `version.ts` says 6. `messages.ts` header says three daemon-to-client record shapes; `protocol.md` says two channels and omits `hello`. |
| request channel             | `docs/protocol.md:23`                             | yes                  | 1                     | `ProtocolRequestRecord`, `ProtocolResponse` in `messages.ts`                                                                  | yes; the code never says "channel"                                                                                                                                               |
| event channel               | `docs/protocol.md:26`                             | yes                  | 1                     | `EventHub.subscribe`; `messages.ts` comment on `subscribe`                                                                    | yes; the code says "event stream"                                                                                                                                                |
| SDK passthrough             | `docs/protocol.md:37`                             | yes                  | 2                     | `SdkControlMutation`, `SdkControlRead` (`messages.ts`); `sdk-passthrough.ts` header                                           | yes                                                                                                                                                                              |
| conversation operations     | `docs/protocol.md:40`                             | yes                  | 1                     | no symbol; the rest of `ProtocolRequest`                                                                                      | No: the doc's list omits `permission-response`                                                                                                                                   |
| the fold                    | `next-agent-state.ts` header                      | yes                  | 0                     | `nextAgentState`                                                                                                              | yes                                                                                                                                                                              |
| `AgentState`                | doc comment of `AgentState`                       | yes                  | 0                     | `src/core/protocol/agent-state.ts`                                                                                            | Partly: `architecture.md:69` lists "the transcript leaf"; the type has no such field (the leaf is in `SessionState`)                                                             |
| `SessionState`              | doc comment of `SessionState`                     | yes                  | 0                     | `src/core/protocol/session-state.ts`                                                                                          | yes                                                                                                                                                                              |
| activity, four values       | doc comment of `AgentActivity`                    | no (no comment)      | 3                     | `next-agent-state.ts` header (`pending` only); `fold-sdk-message.ts`, `with-queued-message.ts`, `foldEvent` (the transitions) | yes for `pending`; the other three are defined nowhere in prose                                                                                                                  |
| daemon bookkeeping event    | `docs/protocol.md:175`                            | yes                  | 1                     | `AgentEvent` in `agent-event.ts`                                                                                              | No: the doc's table omits `permissionRequested` and `permissionResolved`                                                                                                         |
| stamp, stamped event        | `docs/protocol.md:191`                            | partly (events only) | 3                     | `EventHub.emit`, `Unstamped`, `EventHub.deliverUserMessage`; `ids.ts` `NodeId` comment                                        | No for prompts: see "Needs a decision" 1                                                                                                                                         |
| settlement, settled         | glossary "Settled"                                | yes                  | 2                     | `sessionSettled`, `settled` in `selectors.ts`; `EventHub.whenSettled`                                                         | Partly: see "Needs a decision" 3                                                                                                                                                 |
| settled prefix              | glossary                                          | no                   | 2 (search, then file) | `settledPrefixLengths` doc comment, `src/loader-oracle/context-check.ts:31`                                                   | yes; a different concept from settled                                                                                                                                            |
| `EventHub`                  | class doc comment                                 | yes                  | 0                     | `event-hub.ts`                                                                                                                | yes                                                                                                                                                                              |
| shared / one-sided class    | `docs/stream-merging.md:46`                       | yes                  | 1                     | no symbol; `TwinExpectation` values                                                                                           | yes                                                                                                                                                                              |
| classification              | `stream-classification.ts` header                 | yes                  | 1                     | `expectsSessionTwin`, `expectsSdkTwin`, `twinOnOther`, `TwinExpectation`                                                      | yes; `TwinExpectation`'s comment points at a spec for the table, not at `stream-merging.md`                                                                                      |
| exclusion, `scanExcluded`   | `docs/stream-merging.md:127`                      | yes                  | 2                     | `stream-merge.ts` header; `SessionState.scanExcluded`; `withScanExclusionEnded`                                               | yes                                                                                                                                                                              |
| skip, `skipTolerated`, owed | `SessionState.skipTolerated` comment              | partly               | 3                     | `Resolved` comment (`stream-merge.ts`); `applyMergeStep`; `sessionSettled`                                                    | yes; "owed" is prose only                                                                                                                                                        |
| anomaly and kinds           | `docs/stream-merging.md`, "Anomalies"             | partly               | 4                     | `TrackerAnomaly`; `applyMergeStep`; `observeEvent`; `tracked-session-log.ts`; `event-hub.ts`                                  | No: see "Needs a decision" 2 and 5                                                                                                                                               |
| diagnostic bundle           | `docs/stream-merging.md:187`                      | yes                  | 1                     | `AnomalyRecorder.write`                                                                                                       | yes                                                                                                                                                                              |
| anchor, `awaitingAnchors`   | `SessionState.awaitingAnchors` comment            | no (uses the word)   | 4                     | `relink.ts` (`CompactBoundary`, `parentOfPreserved`); `build-tree.ts` (`pendingBlockByAnchor`); `context-check.ts:57`         | no living doc defines it                                                                                                                                                         |
| leaf family                 | `docs/stream-merging.md:151`                      | partly               | 4                     | `ContextTree.leaf`; `SessionState.treeLeaf`, `pendingLeaf`; `leaf` selector; `leafEntryId`                                    | Partly: see "Needs a decision" 4                                                                                                                                                 |
| canonical entry, first-wins | `entry-stream.ts` header                          | yes                  | 1                     | `CanonicalEntryFilter`; `SessionTracker.push`                                                                                 | Partly: `CanonicalEntryFilter`'s comment says the daemon's session tracker shares it; `SessionTracker.push` has its own `entryIndex.has` check                                   |
| `SessionTracker`            | file header of `session-tracker.ts`               | yes                  | 0                     | same                                                                                                                          | yes                                                                                                                                                                              |
| file follower               | `docs/stream-merging.md:16`                       | yes                  | 1                     | `SessionLogFollower`                                                                                                          | yes; three names in use                                                                                                                                                          |
| scan, startup scan, rescan  | `docs/stream-merging.md`, "Startup, live, switch" | yes                  | 2                     | `TrackedSessionLog.start`, `open`, `rescanNeeded`; `rescanSession`                                                            | yes                                                                                                                                                                              |
| switch                      | same section                                      | yes                  | 1                     | `TrackedSessionLog.switchTarget`, `runWorker`                                                                                 | yes                                                                                                                                                                              |
| writer gate                 | `docs/stream-merging.md:267`                      | no (uses the word)   | 3                     | `RwGate`; `RequestHandlerDeps.gate`; comment in `createRequestHandler`                                                        | The code calls it "the request gate"                                                                                                                                             |
| cursor                      | `README.md:184`                                   | yes                  | 2                     | `GetEntriesSnapshotRequest.since`; `SessionTracker.entryIdsAfter`; `CanonicalEntryFilter`                                     | yes                                                                                                                                                                              |

## Hard to find

- **anchor**: three docs and the glossary say a boundary "awaits its
  anchor" and none says what it is. The answer is in `relink.ts` and
  `build-tree.ts`, which are tree code, not merge code.
- **activity values**: `AgentActivity` has no comment. `pending` is
  explained in the header of `next-agent-state.ts`. `working` and
  `compacting` are defined only by the assignments in the fold.
- **leaf-eligible**: used in two docs and one field comment. The
  definition is the comment on a private function, `leafEntryId` in
  `query-message.ts`. The dequeue case is only in `withQueueDrained`.
- **owed**: prose only. The exact rule is the body of `sessionSettled`,
  which also exempts the session's start node; no doc mentions that.
- **head-mismatch**: the kind is in code font in the code and not in the
  doc. The definition is the body of `applyMergeStep`. "Head" is
  explained nowhere.
- **anomaly kinds as a set**: the doc's list and `TrackerAnomaly` differ,
  so the list has to be rebuilt from four files.
- **writer gate**: the doc's word does not occur in the code. A search
  for "gate" finds `RwGate` and "the request gate".
- **skip**: the definition is a comment on `Resolved` in the merge
  library, reached only from `applyMergeStep`.
- **stamp (prompt)**: the event stamp is documented in `protocol.md`.
  The prompt stamp took a read of `EventHub.deliverUserMessage`, because
  two docs disagree.
- **settled prefix**: not in the glossary, and "settled" there means
  something else. Found by search only.
- **conversation operations, shared class, one-sided class, request
  channel, event channel**: found at once in the docs, but no code
  symbol or comment uses these words, so nothing keeps them true.
- **`TwinExpectation`**, `session-tracker.ts`, `tracked-session-log.ts`,
  `entry-stream.ts`, `anomaly-bundle.ts`, `stream-merge.ts`: their
  comments cite closed specs (`docs/specs/session-tracker.md`,
  `docs/specs/stream-merge.md`) as the place the concept is defined.

## Needs a decision

1. **Does the daemon stamp a prompt's uuid? The code says yes.**
   `docs/stream-merging.md:60`: "clauctl does not stamp
   `SDKUserMessage.uuid` (the CLI would persist it —
   `derisk/uuid-stamping/`)". `src/core/protocol-server/event-hub.ts:241`:
   `const stamped: SDKUserMessage = { ...message, uuid: newEntryId() };`.
   `docs/user-message-tracking.md:60-62`, `docs/protocol.md:217` and
   `agent-state.ts:66` agree with the code. The table cell in
   `stream-merging.md` is wrong. The same row marks prompts as
   session-only; that still holds for the SDK's frames, but the fold
   treats a queued prompt's node as `expected` (`twinOnOther`), because
   its dequeue is its `query` observation.

2. **Anomaly kinds: the doc list and the type differ.**
   `docs/stream-merging.md:175-180` lists `order-violation`,
   `classification`, head-mismatch, `awaiting-anchor`, `malformed-line`,
   "follower failure". `src/core/protocol/tracker-anomaly.ts:2-8` has
   `"merge-error" | "head-mismatch" | "classification" |
   "awaiting-anchor" | "malformed-line" | "follower-failure"`.
   `order-violation` is a `MergeErrorKind` of the merge library, and
   `observe-on.ts:86-89` reports it as `merge-error`. No living doc
   mentions `merge-error`. Decide whether the doc lists the wire kinds.

3. **"Settled" has three subjects, and the agent-level sentence does not
   match the code.** Glossary: "A session is settled". Doc
   (`stream-merging.md:137`): "A session file is settled". Doc
   (`stream-merging.md:140`): "The agent is settled when the query file
   is the tracked file and is settled." Code (`selectors.ts:55-62`):
   `settled(state)` is `sessionSettled` of the `querySessionId` session,
   and true when there is none. It does not compare `querySessionId`
   with `fileSessionId`. A session announced on `query` whose only
   pending nodes are excluded from `session` is settled by the code
   while the follower is still on another file. Decide one subject, and
   whether the doc or the selector is right. Also: "settled prefix"
   (`context-check.ts:31`) is a fourth use with a different rule (tool
   calls answered, anchors present). It could be renamed, for example
   "complete prefix".

4. **Leaf: three concepts, eight names.** The concepts are the tree
   leaf, the pending leaf, and the two combined. Counts in living docs
   and `src`: "current leaf" or "current-leaf" 14, "context leaf" 4,
   "tree leaf" 3, "context-tree leaf" 1, "transcript leaf" 1, "tip"
   (not counted). "Context leaf" is used for two of the concepts.
   `docs/protocol.md:172`: "the context leaf after this entry" is the
   tree leaf (`sessionEntry.leaf`). `docs/stream-merging.md:151`: "The
   context leaf a client cuts history at is per file: the last
   leaf-eligible query observation still pending on `query`, else the
   file's context-tree leaf" is the combined value. `get-entries`
   returns the tree leaf (`tracker.leaf`) and calls it "the current-leaf
   occurrence" (`messages.ts:228`). After settlement the two are equal
   only if the pending leaf has resolved. I drafted "tree leaf",
   "pending leaf" and plain "leaf". The alternative for the third is
   "context leaf".

5. **Which stream does a fold-detected anomaly report belong to?**
   `docs/protocol.md:189`: "It is a node of the stream whose observation
   was anomalous." `docs/stream-merging.md:193-194` says the same.
   `src/core/protocol-server/event-hub.ts:389-391`:
   `if (this.state.anomaly !== undefined) { this.reportAnomaly("query",
   this.state.anomaly, foldInput); }`. Every fold-detected anomaly is
   reported on `query`, including one raised by folding a `sessionEntry`.
   Only tracker-detected anomalies carry `stream: "session"`.

6. **"Event channel" or "event stream".** "Event channel": 2 uses, both
   in `protocol.md`. "Event stream": 19 uses in living docs and `src`,
   including the heading "The event stream" and the doc comment of
   `AgentEvent`. The glossary's Stream entry lists "channel" under
   _Avoid_ for a merge stream. "Event stream" collides with **stream**
   (the two merge streams). Pick one.

7. **Protocol version.** `docs/architecture.md:54`: "(`clauctl-protocol`,
   version 1)". `src/core/protocol/version.ts:2`:
   `export const PROTOCOL_VERSION = 6;`. The doc should not state a
   number.

8. **`protocol.md` omits the permission requests and events.** The
   request list (lines 40-42, 247-282) has no `permission-response`. The
   bookkeeping table (lines 178-189) has no `permissionRequested` or
   `permissionResolved`. All three are in `messages.ts` and
   `agent-event.ts`.

9. **File follower: three names.** "file follower" 5, "log follower" 1,
   `SessionLogFollower` 11, plus "the follower". The glossary's Tracked
   file entry says "the daemon's follower". The class says "log"; the
   docs say "file". The code also says "session log" (5) and "log
   entry" where the glossary says "session file" and "entry".

10. **"Writer gate" or "request gate".** "writer gate": 1 use
    (`stream-merging.md:267`); "reader/writer gate": 1 (`set-context.ts`).
    "request gate": 2 (`request-handlers.ts:64`,
    `tracked-session-log.ts:51`). I drafted "request gate".

11. **"Query file".** 20 uses in `src` and docs, including the doc
    comment of `AgentState.querySessionId` ("The query file"). The
    glossary lists "query session" under _Avoid_ and does not mention
    "query file". It names the same thing as "the session the
    transcript shows".

12. **"Class" has two senses, "classification" has three.** A class is a
    table row, and also the `type/subtype` label `classOf` returns. A
    classification is the table, a `TwinExpectation`, and an anomaly
    kind. The drafts keep the first two apart; the anomaly kind keeps
    its wire name.

13. **`AgentState` in `architecture.md`.** Line 69 lists "the transcript
    leaf" and "current session id" as fields. The type has
    `querySessionId` and `fileSessionId`, and no leaf.

14. **Duplicate frames.** `docs/protocol.md:163`: "when the SDK repeats a
    uuid, only the first copy is forwarded." The code
    (`event-hub.ts:262-286`) drops a repeat only when the tracked file's
    index holds the uuid and the merge no longer has the node. I could
    not verify what happens to a repeat that arrives while its node
    still pends; the merge's `order-violation` is the likely path.
