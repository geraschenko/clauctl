# The three views of a session

We have three ways of thinking about a session: what's in the session file,
what's presented to the assistant model, and what's presented to the user. It's
important not to conflate them.

## 1. What's in the session file

The raw jsonl entries with their parent pointers — write-order truth. Entries
appear in the order events happened: parallel tool calls chain as they stream,
each result parents on its own call at completion, and the next turn parents on
whatever entry is the file tip when it is written (the last-WRITTEN result, not
a position fixed at call time). The file accumulates forks (rewinds, abandoned
branches), compact boundaries, re-persisted duplicates. Nothing here is what
anyone _sees_; it is the substrate both other views are computed from.

Owned by: `src/core/session/` (parsing, canonical first-wins dedup, the
follower), `SessionTreeBuilder` in `src/core/tree/build-tree.ts` (the full
occurrence tree).

## 2. What's presented to the assistant

`ContextTree` (src/core/tree/context-tree.ts) is the assistant's view: every
full-tree occurrence except boundary rows, each under its context predecessor
(parallel groups linearized[^groups], entries the loader always drops marked
`excluded`), so `contextAt(ref)` is the context the assistant had with `ref` as
the tip and `contextAt(leaf)` is what the next turn will see. Every
read of the assistant's context (`get-context`, the daemon's `leaf`, the
`contextChanged` event, `/tree` picks) goes through it.

Note that the SDK function `getSessionMessages` does _not_ supply the assistant
view; see [protocol.md](protocol.md) for details.

## 3. What's presented to the user

The display tree is the order in which messages appear in the TUI transcript (src/core/tree/display-tree.ts, src/tui/). This represents the user's view, which is different from both other views in two important ways. First, pre-compaction history survives on the screen above the "context compacted" banner, so in the display tree compaction boundary entries have parents, whereas in the context tree a compaction boundary is always a root because the assistant sees nothing before it. Second, a prefix of the relinked messages in a compaction boundary are hidden when they match the suffix of the messages immediately prior to the boundary. This is basically to address the fact that when you `/compact`, the TUI user expects to "continue from the summary", whereas the assistant actually sees the summary followed by the exact message it sent immediately prior to compaction.

Some rows are **display-only**: the display tree inlines them on the path the user sees, but they lie on no context path, because the assistant never sees them. The one kind is a refusal under a tool call: the `model_refusal_no_fallback` system entry and the API-error assistant written under it, before the call's result (docs/specs/context-tree.md, Edge cases). Inlining them keeps what the TUI shows recoverable from `pathToLeaf`, for example after a detach and reattach. Display-tree paths are therefore not assistant context: anything that needs the assistant's context reads the context tree.

A critical relationship between the two trees is that if X is a parent of Y in the display tree and Y is not display-only, then `contextAt(Y)` _must_ equal `[...contextAt(X'), Y]`, where X' is the nearest display ancestor of Y (X itself or above) that is not display-only. This property ensures that even though the user and assistant have different views of the conversation, `set-context --rewind-to X` (i.e. setting the leaf to X) has the effect of resetting both views to whatever they were when X had just happened. Rewinding to a display-only row rewinds to its X': no request ever carried a context ending at a display-only row. Asked after such a rewind, an agent reports seeing neither the refusal nor the API error.

## How the views are kept

All three trees are **rolling builders** (`SessionTreeBuilder`,
`ContextTreeBuilder`, `DisplayTreeBuilder` in `src/core/tree/`): each is
pushed one entry at a time, in file order, and extends its structure
incrementally; a dependent builder reads its upstream's nodes through a
cursor. The structure is a function of the entry sequence alone, so a tree
built live, entry by entry, equals the tree a restart rebuilds from the file.
Nothing is ever rebuilt per request.

Two holders run the same builders with different retention:

- **The daemon** (`SessionTracker`, src/core/protocol-server/session-tracker.ts)
  keeps view 2 (and 1, but only because it's require to build 2) for the tracked
  file — an index of byte ranges plus the
  full and context trees — and no entry payloads; it serves `get-entries`,
  `subscribe-with-history`, and `get-context` by re-reading payloads by range. It computes the leaf
  and `contextChanged` and stamps them onto the `sessionEntry` events it
  emits.
- **The TUI** (one `SessionTree` per session id, held by `SessionTrees`,
  src/tui/session-trees/session-trees.ts) keeps view 3 (also 1 and 2, but only because
  they are required to build view 3). It is fed by the
  `ResolutionBuffer` (src/core/resolution-buffer/): the history entries
  of `subscribe-with-history` that the seed had resolved, as `history`
  nodes, then each node the stream merge resolves, with the events
  observed under it. It holds
  every resolved entry so `/tree` and transcript rebuilds read local
  state and never refetch. Entries enter the builders when the stream
  merge _resolves_ them, not when they arrive: the trees are a function
  of the resolved prefix, and the transcript renders that prefix followed
  by the arrival rendering of the buffer's pending events, which the SDK
  has shown but the file has not yet caught up to
  ([`stream-merging.md`](stream-merging.md)). Both parts are elements:
  the resolved part's come from `TranscriptElements` (src/view), a
  pending event's notices from `eventNotices`. A rebuild recovers the
  notices entries record (`entryNotices`: informational, model refusals;
  model and permission-mode changes) and loses those only an event
  carried, except the unacknowledged notices (below). The
  `showResolvedBoundary` setting draws the seam.

Both restart the trees on `sessionFileChanged` and rebuild them from the
new file's scan (the TUI keeps the entries: first-wins per uuid, the scan
re-emits them). How the entry stream reaches a client, and why the
daemon's and the TUI's trees agree, is in
[`protocol.md`](protocol.md) and
[`stream-merging.md`](stream-merging.md).

### Unacknowledged notices

An anomaly report is in no session file, and anomalies cluster around
context changes, which rebuild the transcript. So the TUI keeps the
notices the user may not have seen and draws them again after every
rebuild (`UnacknowledgedNotice`,
src/tui/interactive-mode/unacknowledged-notice.ts).

- **What is listed.** Each startup warning (a problem the TUI found in
  the keybindings or settings file when it started), and each anomaly
  report (a `trackerAnomaly` event) when it arrives, inside a scan window too. No other notice an
  event carries is listed: a rebuild drops `compacting`, the permission
  notices, `turnFailed` and `notification`.
- **What acknowledges.** Submitting a prompt, answering a permission
  request or an AskUserQuestion, or changing the context (`/tree`
  navigation, a rewind), in this TUI. The list empties when the user
  acts, before the request is sent: an anomaly the action provokes
  arrives afterwards and is unacknowledged. Inside a scan window the
  transcript is blank, so an action there empties nothing. Nor do a local
  command (`/model`, `/effort`), an interrupt, a permission-mode change,
  or a context change made by another client.
- **At a rebuild.** A `conversation_reset` frame empties the transcript
  and counts as one. The listed notices are drawn at the bottom of the
  rebuilt transcript, in arrival order, below any pending items; they
  join the resolved part when those items do. They stay listed. An
  acknowledged notice is not drawn again.
- **Between rebuilds.** Nothing moves or disappears, acknowledged or not.
- **No session filter.** A listed anomaly is redrawn whichever session
  file it concerned.
- **Not in `AgentState`.** The list is this TUI's; a reattach starts with
  the new process's startup warnings only.

## Historical note: `loadedContext`

`loadedContext` (src/loader-oracle/loaded-context.ts) is clauctl's implementation of the
claude CLI's exact load pipeline (stages 1–4: relink + cut, leaf walk,
parallel-group expansion, resume sanitization — docs/specs/session-tree.md
"Ground truth"), including its unintuitive parts, e.g. recovering the attachments and
injected messages hanging off a parallel group's calls and results. It was the
implementation of view 2 before `ContextTree`, and it remains the fidelity
oracle the context tree is checked against at every settled prefix
(src/loader-oracle/context-check.ts, scripts/check-context-at.ts). Clauctl no longer
uses it.

## Footnotes

[^groups]: `ContextTree` exists to answer `contextAt` for any point of the file by
    lookup, which requires one fixed linearization of each parallel tool
    group; it keeps file order. The CLI's loader instead splices a group's
    off-path results after the last on-path assistant entry, so its order
    inside an interleaved group depends on the tip. The two differ only in
    the order of `tool_result` blocks inside the merged user message
    (docs/specs/context-tree.md, "Group order is canonical"). Our order
    never reaches the API, so this costs nothing; the loader's own
    tip-dependent reordering does mean that a rewind into a group can miss
    the prompt cache even inside its window.
