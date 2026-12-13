# Glossary

The words clauctl uses for its own concepts, for the whole repo. So far
it covers the stream merge and the transcript built on it; other areas
are added as work touches them. Use the term as written, in code,
comments, docs and reports, and none of the words under _Avoid_. An
_Avoid_ word is avoided for that concept only: the same word may be the
right one for something else.

A top-level doc may define a term again where its reader needs it. That
definition must agree with this page, which is the one to change first.
How to add or change a term: [`AGENTS.md`](AGENTS.md).

## What the daemon observes

**Entry**:
One line of a session file, as parsed (`SessionEntry`). An entry with a
uuid has an `EntryId`.
_Avoid_: record, row, message (for a line of the file)

**Frame**:
One `SdkFrame` the SDK's `Query` yields, carried by an `sdkFrame`
**event**: an `SDKMessage`, an **undeclared frame**, or an **unpinned
frame**.
_Avoid_: SDK event, packet

**Undeclared frame**:
A **frame** the CLI sends that `sdk.d.ts` does not declare and clauctl
declares itself (`UndeclaredSdkFrame`).
([`claude-agent-sdk.md`](claude-agent-sdk.md), "The query stream carries
frames the SDK does not declare")

**Unpinned frame**:
A `system` **frame** the CLI can send by its own code, that `sdk.d.ts`
does not declare and no SDK test has provoked (`UnpinnedSystemFrame`).
clauctl knows its subtype alone and reads nothing else of it. It becomes
an **undeclared frame** once a test provokes it.
([`claude-agent-sdk.md`](claude-agent-sdk.md), "The query stream carries
frames the SDK does not declare")
_Avoid_: bare frame, bare variant

**Unknown frame**:
Something the `Query` yields that is no **frame**: neither the SDK nor
clauctl declares its type, or its `system` subtype. Carried by an
`unknownSdkFrame` **event** and reported as an `unknown-frame` anomaly.
_Avoid_: surprise frame, undeclared frame (for one we have not declared)

**Event**:
One `AgentEvent`: a **frame**, an **entry**, or a fact the daemon adds.
A subscriber receives every event after its **seed**, in one order.
([`protocol.md`](protocol.md), "The event stream")
_Avoid_: step, update, message (for an `AgentEvent`)

**Fold step**:
One application of `nextAgentState` to one **event**. Say it only when
the fold itself is the subject; otherwise say "event".
_Avoid_: step (alone), tick

**Tracked file**:
The session file the daemon's follower reads, named by
`AgentState.fileSessionId`.
_Avoid_: current file, file session

**The session the transcript shows**:
The session `AgentState.querySessionId` names: the one the SDK is
running. It is ahead of the **tracked file** between a `/clear` and the
follower's switch.
_Avoid_: query session, current session, active session

**Session totals**:
A session's running cost and per-model token counts so far, as the CLI
last reported them (`SessionTotals`): in a result frame, or in a
`cost-state` entry of the **tracked file**. They
include the session's sub-agents, and a fork's include its parent's.
`SessionState.sessionTotals` holds the last report.
_Avoid_: usage (that is one request's token counts), spend, cost (alone)

**Cache expiry estimate**:
When a session's prompt cache is expected to expire: the timestamp of
the last assistant entry that wrote to the cache, plus the lifetime its
usage names (`SessionState.cacheExpiryEstimateMs`). The footer shows the
time left as the cache time. An estimate: a request can miss before it
and hit after it (`docs/derisk/cache-lifetime/FINDINGS.md`).
_Avoid_: cache timeout, TTL (alone)

**Model facts**:
What a result frame says about a model itself and not about a session:
its context window, its output limit and how it was priced
(`ModelFacts`). `AgentState.modelFacts` keeps them by model id.

## Stream merge

Mechanism: [`stream-merging.md`](stream-merging.md).

**Stream**:
One of the two orders an **event** can be synchronized with: `query`
(the order of the **frames**) or `session` (the append order of the
**tracked file**). An event belongs to exactly one (`eventStream`). The
name says what the event is ordered against, not where it came from.
_Avoid_: channel, source, side (as a noun for a stream)

**Node**:
One id of the merge of a session's two **streams** (`NodeId`): an
entry's uuid, or an id the daemon stamps on an **event** that has none.
An event names one node, except a steer's `queued_command` attachment and
a refused slash command's line, which name two (`eventNodes`).
_Avoid_: merge id, item, uuid (for a node's id), stamp (as a noun for the
id the daemon stamps on an event)

**Owner node**:
The **node** an **event** or **entry** is content of (`eventOwnerNode`,
`entryOwnerNode`). It is the event's only node, except for an entry that
records a prompt under a uuid of its own: a steer's attachment is content
of the prompt it steered, and a refused slash command's line is content
of the prompt that sent it.
_Avoid_: first node, primary node

**Twin**:
The other **stream's** observation of the same **node**: an assistant
**frame** and its **entry** are twins. `twinExpectation` says whether an
item's twin is `expected`, `possible` or `none`.
_Avoid_: pair, counterpart, echo

**Observed**:
A **node** is observed on a **stream** when the fold has handed the merge
an **event** of that stream that names it. `SessionState.observedNodes`
lists the nodes observed by the event just folded.
_Avoid_: seen, received, recorded

**Pending**:
A **node** is pending on a **stream** when it is **observed** there and
not yet **resolved**.
_Avoid_: waiting, in flight

**Resolved**:
A **node** is resolved when it is **observed** somewhere, every stream
that could carry it has shown or passed it, and every node before it is
resolved. Nodes resolve in an order consistent with both streams, and the
merge then forgets them.
_Avoid_: settled, merged, confirmed, done

**Settled**:
A session is settled when the file owes it nothing: no **node** the file
must carry is **pending** on `query`, and no boundary awaits its anchor.
_Avoid_: resolved (for a session), synced

**Scan window**:
The **events** from a `sessionFileChanged` to the next `scanComplete`,
during which the follower delivers the lines a file already held.
_Avoid_: scanning phase, replay, reload

## Subscribing

**Seed**:
The `AgentState` a subscribe response carries, with every earlier
**event** folded in: the state a subscriber folds later events onto. It
is the snapshot of the actor pattern. "Snapshot" alone is the general
word for any answer that later events continue (a `get-entries`
response is one too), so say "seed" for this state.
_Avoid_: initial state, cut

**History entries**:
The entries that `subscribe-with-history` answers with its **seed**:
every uuid-bearing entry of the **tracked file** whose event the seed has
folded.
_Avoid_: history (alone), entries (alone, for these), SessionHistory

**Resolved node**:
A **resolved** **node** with the content one subscriber has for it
(`ResolvedNode`, from the resolution buffer). Its three kinds follow.
_Avoid_: resolution, resolved entry, resolved event

**History node**:
A **resolved node** that the **seed** had already resolved: it holds a
**history entry** and no event.

**Pending-at-seed node**:
A **resolved node** that was **pending** in the **seed**: it holds its
**history entry**, if the file had delivered one, and whichever of its
events came after the seed.

**Subscription node**:
A **resolved node** first **observed** after the **seed**: it holds every
event of the node.

## Trees

Mechanism: [`session-views.md`](session-views.md).

**Context tree**:
The tree in which the path from a root to a place, without the excluded
**entries** on it, is the context the assistant had with that place as
the tip (`ContextTree`). An entry a compact boundary preserves has
several places (occurrences) in it. Compact boundaries are not in it.
_Avoid_: conversation tree, message tree

**Display tree**:
The tree of what the TUI presents to the user, before the presentation
policy and **notices** (`DisplayTree`). It is the **context tree** with
each compact boundary put back where it is shown, and without the
occurrences a boundary hides, so the entries before a compaction stay
above it.
_Avoid_: transcript tree, view tree

**Display path**:
The path in the **display tree** from the root to the leaf: the
**entries** the transcript shows, in order.
_Avoid_: history (for this path), transcript path, branch

## Transcript

**Element**:
One piece of a conversation that a presentation can show, as data
(`Element`): a text block, a tool call with its result, a **notice**.
_Avoid_: item, block, component (for the data)

**Notice**:
An **element** that reports something beside the conversation
(`NoticeElement`): what an **event** reports (`eventNotices`), what a
`system` **entry** records (`entryNotices`: informational text, a model
refusal), or a change of model or permission mode between entries.
_Avoid_: system message, status line

**Unacknowledged notice**:
A warning from the TUI's startup (a keybindings or settings problem), or
the **notice** of a `trackerAnomaly` **event**, that arrived after the
user's last acknowledging interaction in this TUI
(`UnacknowledgedNotice`). Every transcript rebuild draws it again
([`session-views.md`](session-views.md), "Unacknowledged notices").
_Avoid_: sticky notice, pinned notice

**Resolved part**:
The part of the transcript drawn from **resolved nodes**. After a
rebuild it is the **display path**. A node that resolves later without an
entry keeps what its events drew at arrival, until the next rebuild.
_Avoid_: history, committed part

**Pending part**:
The part of the transcript after the **resolved part**: the **events**
whose **owner node** is still **pending**, each drawn as it arrived.
_Avoid_: live part, tail, preview

**Placed node**:
What the TUI transcript keeps of a **node** to key and place its
**elements** (`PlacedNode`): its id, its parent tool call, its time and,
for an assistant node, its API message's id. `AssistantNode` and
`UserNode` are the ones built from a **frame**. One API message is
several assistant nodes, one per content block.
_Avoid_: frame, placed message, message (for the transcript's record)
