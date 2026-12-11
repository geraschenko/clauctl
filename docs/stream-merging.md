# Merging the query stream and the session file

Deep dive behind [`protocol.md`](protocol.md): how the
daemon turns two unsynchronized views of one `claude` process into the
single event stream a client folds. The specs are
[`specs/stream-merge.md`](specs/stream-merge.md) (the library) and
[`specs/session-tracker.md`](specs/session-tracker.md) (the daemon's use
of it); this page is the living explanation. The terms are defined in
[`glossary.md`](glossary.md).

## Two views of one process

The `claude` process does things in some order we cannot see. We observe
it through two sequences, each faithful and ordered but lossy: the
`SDKMessage`s the `Query` yields, and the canonical entries of the
session jsonl, delivered by a `tail -f`-style follower
(`src/core/session/entry-stream.ts`). The two **merge streams** are named
for them, `query` and `session`, and a stream is the set of events whose
position is **synchronized with** that sequence — not the set of events
that sequence produced. Every `AgentEvent` is a node of exactly one
stream (`eventStream` in
`src/core/agent-state/stream-classification.ts`; the per-event table is in
[`protocol.md`](protocol.md), "The event stream"): SDK frames and the
daemon's echoes of what it sends the `Query` (dequeues, `compactSent`,
`sessionAppended`, …) are `query` nodes; file entries and the follower's
own marks (`scanComplete`, `sessionFileChanged`, `contextChanged`) are
`session` nodes. The names are slated for a rename to `sdk`/`file`
([`follow-ups/stream-naming.md`](follow-ups/stream-naming.md)).

Neither sequence suffices alone. The SDK never echoes a prompt, never
shows a steered prompt or an attachment, and cannot be replayed after the
fact; the file has all of that but lags the SDK by a flush,
omits everything that is not persisted (`result`, `stream_event`, status
and rate-limit messages, hook events), and cannot tell a client what the
model is doing _now_. Together they can, if we know which stream carries
what and can correlate the shared nodes.

Correlation is by uuid: every `SDKMessage` carries one, and every
persisted entry of a shared class carries the same uuid in the file. The
**assumption** the whole design rests on, and which the daemon actively
tries to falsify (anomalies, below): the two streams are two views of one
process **in the same order**.

## The classification table

Which streams carry an id of a given class. A class with both columns
populated is **shared**: the same uuid appears on both streams. A class
with one column is **one-sided**: the fold can promise the merge that the
other stream will never show it.

<!-- dprint-ignore -->
| class                                                                                                                                                     | query                        | session   | note                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assistant` (API-error synthetics included: model `<synthetic>`, `isApiErrorMessage: true`)                                                               | ✓                            | ✓         |                                                                                                                                                                                                                 |
| `assistant` resume turn closer: model `<synthetic>`, "No response requested.", not `isApiErrorMessage`                                                    |                              | ✓         | the resumed CLI closes a turn the file left open (an interrupt); persisted with the next prompt, never emitted                                                                                                  |
| `system/local_command` (slash-command output)                                                                                                             | ✓ as `assistant`             | ✓         | same uuid, different class on each stream                                                                                                                                                                       |
| `system/local_command` with `submitUuid` (a refused slash command's line) |  | ✓ | a fresh uuid no frame carries; `submitUuid` is the stamped prompt's uuid, the entry's owner node, so the entry twins with the prompt's dequeue (`tests/sdk/refused-slash-command.test.ts`, [`derisk/submit-uuid-alias/FINDINGS.md`](derisk/submit-uuid-alias/FINDINGS.md)) |
| `user` tool results, compaction summary                                                                                                                   | ✓                            | ✓         |                                                                                                                                                                                                                 |
| `user` `<local-command-stdout>` (a slash command's output logged as a `user` entry; `/compact`'s "Compacted")                                             | ✓ with `isReplay: true`      | ✓         | never `isMeta`; the CLI replays the entry to the SDK consumer                                                                                                                                                   |
| `system/compact_boundary`                                                                                                                                 | ✓                            | ✓         |                                                                                                                                                                                                                 |
| `system/model_refusal_fallback`, `system/model_refusal_no_fallback`                                                                                       | ✓                            | ✓         | believed, unpinned: no test provokes a refusal                                                                                                                                                                  |
| `user` prompts (ours and the CLI's `<command-name>` entries)                                                                                              |                              | ✓         | the query stream never echoes a prompt; the daemon stamps `SDKUserMessage.uuid`, the CLI files the entry under it (`derisk/uuid-stamping/`), and the daemon's dequeue event is the prompt's `query` observation |
| local-command input entries: `<local-command-caveat>` (`isMeta`), `<command-name>` (not `isMeta`)                                                         |                              | ✓         |                                                                                                                                                                                                                 |
| `attachment`                                                                                                                                              |                              | ✓         |                                                                                                                                                                                                                 |
| `system/{stop_hook_summary, turn_duration, api_error, away_summary}`                                                                                      |                              | ✓         |                                                                                                                                                                                                                 |
| `system/informational`                                                                                                                                    | sometimes                    | sometimes | `possible` on both streams: a blocked prompt gives both with one uuid, a hook's `systemMessage` the frame alone                                                                                                 |
| uuid-less sidecars: `queue-operation`, `last-prompt`, `mode`, `permission-mode`, `ai-title`, `custom-title`, `file-history-*`, `agent-*`, `atis-latch`, … |                              | ✓         | no uuid, so they never enter the merge                                                                                                                                                                          |
| `result`, `system/init`, `system/status`, `system/thinking_tokens`, `stream_event`, `tool_progress`, `rate_limit_event`, task/notification/session_state  | ✓                            |           |                                                                                                                                                                                                                 |
| `hook_*`                                                                                                                                                  | ✓ (declared; never observed) |           |                                                                                                                                                                                                                 |

Evidence: the SDK's `sdk.d.ts` (every `SDKMessage` variant carries `uuid`;
optional only on host-pushed `SDKUserMessage`), real session files,
the echoed-message-placement captures, live `/compact`s, and the probes
under `docs/derisk/stream-classification/` and `docs/derisk/uuid-stamping/`.
`tests/sdk/stream-classification.test.ts` pins the table and the same
relative order of shared uuids on both streams, and is where a new row
goes when an anomaly report adds one.

In code the table is two predicates in `src/core/agent-state/stream-classification.ts`:
`expectsSessionTwin(message)` and `expectsSdkTwin(entry)`, both
three-valued (`expected` / `possible` / `none`). The `user`
rule is the subtle one: a `user` entry is shared iff it has a
`tool_result` block, is a compaction summary, or its content starts with
`<local-command-stdout>`; every other `user` entry is a prompt and
session-only. Two classes are `possible`. A `toolDenialKind:
"interrupted"` result: a resumed CLI writes one its query stream never
carries, and live writers of the same shape exist (sdk test
tests/sdk/resume-synthetics.test.ts). And `system/informational`, on
both streams: a prompt a hook blocks gives a frame and an entry with one
uuid, a hook's `systemMessage` gives a frame alone, and the CLI writes
entries (an unknown slash command's warning) with no frame seen
(tests/sdk/notice-sources.test.ts). The two refusals
(`system/model_refusal_fallback`, `system/model_refusal_no_fallback`) are
`expected` on belief: real session files hold the entries and the SDK
declares the frames, but no test provokes a refusal, so nothing pins
that they share a uuid; a head-mismatch anomaly would disprove it.
Unknown rows are treated as
**session-only** — the safe direction, since the entry then goes out on
the wire whole.

The table decides what the merge may exclude: a one-sided id resolves as
soon as its predecessors have, without waiting on the other stream. A
`possible` id merges as shared, but the other stream skipping it is not
reported (`SessionState.skipTolerated`). Until the other stream shows or
skips it, the id pends, and so does everything behind it on its own
stream: a `systemMessage` frame that ends a turn resolves, with the
turn's `result`, when the next entry arrives. Every entry crosses the wire
complete, tagged with the decision (`twinExpectation`).

## `MergeState`

`src/core/stream-merge.ts` is a general-purpose online topological merge of
N ordered lossy views. Each observation of an id on
a stream appends it to that stream's chain; the union of the chains is a
DAG, and the DAG's ancestor relation is all the order the streams jointly
establish. A node is **resolved** once it has been observed somewhere,
every non-excluded stream has moved past it, and all its predecessors are
resolved, so resolution order is a topological sort and, once resolved,
no future observation can precede it. **Pending** on a stream means
observed there and unresolved. Resolved nodes are forgotten: the state
holds only unresolved nodes, so memory is proportional to the lag between
the streams, not to the session.

The fold keeps one `MergeState<NodeId, "query" | "session">` per session
file in `SessionState.merge`. Every event is observed on its stream
(`eventStream`) under its nodes (`eventNodes`): an SDK frame on `query`
and a file entry on `session` under the payload's uuid, a daemon
bookkeeping event on the stream its order belongs to under the uuid the
daemon stamps on it. At an id's first observation the fold excludes the
stream that will never carry it: for a shared-class payload neither, for
a one-sided class the other stream per the table, for a stamped event
always the other stream. Exclusion is extra information handed to the
merge: without it the id would wait for the other stream to move past it;
with it the id resolves as soon as its predecessors do. A prompt the
daemon submits is observed on `query` by its dequeue echo and on
`session` by its entry, so it is pending on `query` in between
([`user-message-tracking.md`](user-message-tracking.md)).

**Settled.** A session file is settled when nothing the file owes is
pending on `query` (an id it may skip, `skipTolerated`, is not owed) and
no boundary awaits its anchor: the file has caught up with everything
the SDK has said. The agent is settled when the query file is the tracked
file and is settled. `EventHub.whenSettled()` is what `get-entries`,
`get-context` and `set-context` await before reading the file, bounded by
`SETTLE_TIMEOUT_MS`. Settlement is stronger than these reads need: it
would suffice for everything pending at request time to resolve. Waiting
on the leaf alone would not — a boundary's anchor, or a shared entry that
is not leaf-eligible, can still be in flight behind a resolved leaf.
`subscribe-with-history` does not wait: it answers the seed and the
tracked file's entries in one synchronous section, and the subscriber's
resolution buffer holds the entries whose nodes still pend at that seed.

**Leaf.** The context leaf a client cuts history at is per file: the last
leaf-eligible query observation still pending on `query`, else the file's
context-tree leaf. Live frames own the leaf until the log catches
up; after a restart the scan resolves at once and the tree leaf wins.

**Duplicates.** Both streams repeat uuids, and the policy on both is
first-wins: a repeat is neither folded nor broadcast — the socket is the
interface we wish the CLI provided, and it would not repeat itself. The
CLI re-emits a shared uuid on the query stream in at least one case
(`/cost` output re-sent after a `/compact` that preserved it); the daemon
treats a frame whose uuid is in the tracked file's index with no
merge node as a duplicate. The file re-persists entries it already wrote,
always right after a compact boundary and not always byte-identically
(`derisk/cli-history-repersistence/FINDINGS.md`: of 237 pairs, copies
differed in `gitBranch`, `toolUseResult`, `promptId`, attachment payload,
`usage`, and twice in `parentUuid` — the boundary's relink baked into the
raw pointer); `SessionTracker.push` drops a line whose uuid it has already
indexed. The CLI's own loader is last-wins, which is why the `loadedContext`
oracle is too ([`session-views.md`](session-views.md)).

## Anomalies

An anomaly is an observation our model says cannot happen. Kinds:

- `merge-error`: the merge rejected an observation, for example an id observed on a stream that already passed it (the merge's `order-violation`, a missed duplicate)
- `classification`: the table is wrong for this uuid
- `head-mismatch`: an id resolved with a stream that should have carried it but didn't
- `awaiting-anchor`: an entry written from a boundary through its anchor does not parent on the entry before it, or a second boundary began to wait. The CLI writes one parent chain from a boundary through its anchor, with attachments in between after an auto-compaction (`tests/sdk/auto-compact.test.ts`)
- `malformed-line`: a jsonl line is not valid json
- `follower-failure`: file truncation, inode replacement, or read error

None is fatal. The daemon reports every anomaly as one `trackerAnomaly`
event, whether its fold detected it (the fold sets `AgentState.anomaly`
on the state it produces, meaning "the event just folded was anomalous";
the daemon reads it and reports right after that event) or something
outside the fold did (the tracker's malformed line or follower failure,
the hub's classification miss at dedup, a query frame outside `SdkFrame`). Reporting writes the diagnostic bundle named by the event's
`bundlePath` (`<agent dir>/anomaly-<timestamp>.json`, suffixed `-2`, `-3`, … within one millisecond: the anomaly, the
merge the failing fold started from, the last 50 context events of both
streams as identities — no `stream_event`s or subagent traffic — with
each entry's `apiMessageId` and `parentUuid`) and logs it; clients show
the notice from the event alone (`eventNotices`, src/view), and `anomaly`
stays a fold-internal signal. A report is not in the session file, so
only a subscriber attached when it happens sees it: what the file holds
is recovered and shown on attach, and an anomaly raised with no client
attached (a startup scan's, for one) reaches the daemon log and its
bundle only. An anomaly's report is
a node of the stream whose observation was anomalous, and its own fold
raises nothing (else a report on a stream with no session yet would be
reported again without end). A merge error leaves the failing
observation unapplied and nothing else; the message or entry is still
folded and broadcast. A frame outside `SdkFrame`
(src/core/protocol/sdk-frame.ts: the SDK's declared union plus the
undeclared frames we know) is the exception: the daemon does not fold it, and broadcasts it as an
`unknownSdkFrame` event instead of an `sdkFrame`, since every
consumer's switch over frame types is closed. Each occurrence is reported as `unknown-frame`, naming the frame's type,
subtype, uuid and field names; the first of each type/subtype writes the
bundle, and later ones name that bundle. A follower failure re-opens and rescans the file as
a switch to the same session id.

Anomalies are the falsifiers of the order assumption and the table. A
report's fixture goes into `tests/sdk/stream-classification.test.ts`.

## The daemon's resident view: `SessionTracker`

`src/core/protocol-server/session-tracker.ts` is the daemon's view of one session
file. It keeps an index (uuid → byte range and class), the rolling full
tree and context tree (`src/core/tree/`), and nothing else. Entry
payloads are never retained — `get-entries {payload: "full"}` re-reads
them by byte range. This is what lets the daemon follow a 100 MB session
with memory proportional to the tree, not the file. Each pushed line
becomes the socket's `sessionEntry` event, with the leaf and last
assistant computed here so clients can fold them without owning a tree;
the entry that completes a compact boundary also yields `contextChanged`.

The TUI's `SessionTree` (`src/tui/session-trees/session-trees.ts`) is the same
function of the entry stream with the opposite retention policy: it keeps
every entry and adds the display tree. Both
compute the same structure from the same stream, which is what makes a
live tree equal the tree a restart recomputes from the file.

**The resolution buffer.** The merge holds node ids and the streams they
were seen on, never payloads. A client that renders resolved nodes pairs
each node with its events in a `ResolutionBuffer`
(`src/core/resolution-buffer/`): it takes the seed state with the
history entries that seed has observed (`subscribe-with-history`; none
for a subscriber without them), then every subscription event with the
state it folded to, and calls back with each resolved node. The history
entries the seed had resolved come first, as `history` nodes in file
order; then the nodes each event resolves, with the event each stream observed under
them (twins arrive together). A node that pended in the seed's merge is
a `pendingAtSeed` node: it holds the history entry it owns, when the
file had delivered one, and the events this subscriber did receive,
which may be none (if its events went out before the subscribe). A node
first observed after the seed is a `subscription` node holding every
event of it. An event or history entry is filed under its owner node
(`eventOwnerNode`, `entryOwnerNode`), so an entry that records a prompt
under a uuid of its own (a steer's `queued_command` attachment, a refused
slash command's line) twins with that prompt's dequeue; an event is filed only when the fold
step observed that node (`SessionState.observedNodes`). A
`sessionFileChanged` drops the session's held history entries and
session-stream events: the rescan delivers them again. `pendingEvents` gives the observed, unresolved tail a client
redraws on a rebuild.

## Startup, live, switch

**Startup.** The daemon opens the file follower on the seed session's file and
scans it: every existing line is pushed through the tracker and folded
with no subscribers attached. Scan entries are excluded from `query`
(`SessionState.scanExcluded`) until the scan meets an id the query stream
already reported or `scanComplete` arrives. A resumed `Query` never
re-reports the file, so the startup scan resolves entirely at once. The
fold state after the scan _is_ the seed: settled, with the tree leaf, the
last assistant's usage and model, and nothing pending.

**Live.** An SDK frame is deduped, folded (routed by `session_id`,
observed on `query`, class exclusion applied) and broadcast, with the
dequeue the queue model implies emitted beside it. A file change wakes
the follower, which reads the new bytes, parses them, pushes each entry
through the tracker and folds and broadcasts the resulting events
(observed on `session`). Sinks run synchronously inside the read,
which is what makes the snapshot/stream handoff cursor-free
(protocol.md, Requests).

**Switch.** When the folded state shows `fileSessionId ≠ querySessionId`
(a `/clear` or `/new`; the query stream announced a new session id), a
worker waits for the old file to settle and go quiet, then under the
writer gate closes the follower, replaces the tracker, emits
`sessionFileChanged`, opens the new file, scans it (excluded from `query`
until the scan meets a live id — a `/clear`'s first turn is on the query
stream before the file exists), and emits `scanComplete`. Clients reset
their per-file model on `sessionFileChanged` and rebuild it from the
scan. `set-context` is a restart on the same file, not a switch.
