# Glossary lookup: session file, trees, context

Area: session file, trees, context. Checked against the working tree on
2026-12-08. No tests were run and no process was started.

## Draft entries

Proposed group heading: `## Session file` for the first four, then the
existing `## Trees` (mechanism: `session-views.md`), then
`## The loader`, then `## Changing the context`.

### Session file

**Session file**:
The append-only jsonl file Claude Code writes for one session id, at
`<configDir>/projects/<projectKey>/<sessionId>.jsonl` (`sessionFilePath`).
Each line is an **entry**. clauctl reads it and appends to it only in
`set-context`.
_Avoid_: transcript, session transcript, transcript JSONL, session jsonl,
the jsonl file, the log

**Session id** (SDK term):
The id Claude Code gives one conversation state, which is also the name of
its **session file** (`SessionId`). One agent has a sequence of them:
`/clear` and `/new` start a new one in the same process.
_Avoid_: conversation id

"Session" alone: leave out. The code has no type for a session apart from
its id, its file and `SessionState`. The existing entry "The session the
transcript shows" already depends on the word, so the Session id entry
above is the place a reader lands.

**Sidecar entry**:
A line of a **session file** that has no uuid (`queue-operation`,
`last-prompt`, `permission-mode`, `ai-title` and others). It is an
**entry** with no `EntryId`, so it is not a **node** and no tree places
it.
_Avoid_: uuid-less entry (the code's only wording), sidecar (alone)

**Subagent traffic**:
The **frames** a subagent produced: those whose `parent_tool_use_id` is a
string (`isSubagentTraffic`). A subagent's entries are in its own session
file, so these frames name no **node** of the tracked file's merge.
_Avoid_: sidechain (that is the entry flag `isSidechain`, an SDK field)

Sidechain: leave out. `isSidechain` is a Claude Code entry field used
unchanged. clauctl only filters on it (`entryToSessionMessage`,
`transcript-levels.ts`, `ContextTreeBuilder.assistantUsage`). I could not
verify from the code which entries of the tracked file carry
`isSidechain: true`.

**Synthetic assistant** (SDK term):
An assistant **entry** Claude Code writes itself, under the model name
`<synthetic>` (`syntheticAssistantKind`). There are two kinds: an API
error, and the **resume turn closer**.
_Avoid_: API-error synthetic (for both kinds)

**Resume turn closer** (SDK term):
The **synthetic assistant** "No response requested." with which a resumed
CLI closes a turn the file left open. It is written to the file with the
next prompt and never appears on the `query` **stream**
(`SyntheticAssistantKind` value `resumeTurnCloser`).

**Compact boundary** (SDK term):
A `system` **entry** with subtype `compact_boundary`. It tells the
**loader** which earlier entries stay in the context
(`compactMetadata.preservedMessages`, parsed by `compactBoundaryOf` into
`CompactBoundary`). Native compaction writes one; so does `set-context`.
_Avoid_: compaction boundary, boundary (alone, outside the tree code),
boundary row (that is its **occurrence** in a tree)

**Compaction summary** (SDK term):
The `user` **entry** flagged `isCompactSummary` that follows a **compact
boundary** and carries the summary text.
_Avoid_: compact summary, summary (alone)

**Preserved entries**:
The entries a **compact boundary** lists in
`preservedMessages.uuids`, in the order the assistant will see them.
In `set-context` they are the request's `entryIds` after
`normalizePreservedUuids`.
_Avoid_: preserved uuids, preserved messages, preserved list, relinked
messages

**Anchor**:
The **entry** a **compact boundary** names in
`preservedMessages.anchorUuid`: the first **preserved entry** is
**relinked** under it. It is the boundary itself, or the **compaction
summary** when the summary comes first in the context.
(Not in my term list. Protocol and stream-merging use "a boundary awaits
its anchor" without defining it, so I drafted it. Check against the
protocol area's draft.)

### Trees

**Occurrence**:
One place an **entry** has in a tree (`TreeNodeRef`, as a string
`TreeNodeStr`). Every entry with a uuid has one raw occurrence
(`{entryId}`). Each valid **compact boundary** that preserves it adds a
**relinked occurrence**. Trees, `get-context` and `set-context --rewind-to`
name occurrences, not entries.
_Avoid_: tree node, ref (for the thing; `TreeNodeRef` is its type), row,
node (alone)

**Relinked occurrence**:
The **occurrence** a **compact boundary** gives a **preserved entry**:
`{entryId, viaBoundary}`, written `<uuid>@<boundary uuid>`.
_Avoid_: relinked node, block node, relinked row, relinked message

**Relink**:
The re-parenting a **compact boundary** instructs: its **preserved
entries** chain under its **anchor** in list order, and an entry written
under the anchor lands on the last of them (`relink.ts`:
`effectiveParent`, `parentOfPreserved`). A boundary whose relink is
invalid (`invalidRelinkReason`) relinks nothing.
_Avoid_: reparenting, splice

**Full tree**:
The tree of every **occurrence** of a **session file**: each raw
occurrence under the parent the file gives it, read through the latest
**relink**, plus every **relinked occurrence** (`FullTree`, built by
`SessionTreeBuilder`). Nothing is removed from it. `format tree
--full-tree` draws it.
_Avoid_: session tree, full occurrence tree, file view

**Context tree** (correction, see "Needs a decision" 4):
The tree over every **occurrence** except those of **compact
boundaries**, in which the path from a root to an occurrence, without the
**excluded** entries on it, is the context the assistant had with that
occurrence as the tip (`ContextTree`, `contextAt`).
_Avoid_: conversation tree, message tree

**Context**:
The ordered **occurrences** the assistant is given at one point of a
session: `ContextTree.contextAt(ref)`. `contextAt(leaf)` is what the next
turn will see. It is a list of entries, not yet of **API messages**.
_Avoid_: effective context, loaded context, what the model sees,
assistant view, history

**Excluded** (context tree):
An **entry** that is in the **context tree** and in no **context**
(`ContextTree.excludedIds`): a tool call with no result in the file, a
result with no call entry, a thinking-only assistant with no surviving
member of its API message, and a **display-only** entry. This is not the
merge's exclusion of a **stream**.
_Avoid_: dropped, dead (for the entry)

**Context predecessor**:
See "Needs a decision" 5: the code uses it for two things. Proposed: the
nearest non-**excluded** ancestor of an **occurrence** in the **context
tree** (`nonExcludedPredecessor`), which is the occurrence just before it
in its **context**. The tree's own edge is the "context parent".

**Parallel tool group**:
The assistant entries that share one API message id, the tool results
that answer their calls, and the attachment, system and meta entries
hanging off those (`ToolGroupLinearizer`). The file records them as a
branching structure.
_Avoid_: parallel group, tool group, group (alone)

**Linearization** (of a parallel tool group):
The chain the **context tree** makes of a **parallel tool group**: its
entries in file order, each the parent of the next. The **loader** orders
a group differently depending on the tip; ours is fixed so that
`contextAt` is a lookup.

**Display-only**:
An **entry** the user is shown and the assistant never receives: a
`model_refusal_no_fallback` system entry under a **parallel tool
group's** entry, and the API-error **synthetic assistant** under it
(`ToolGroupLinearizer.isRefusalRow`). It is **excluded** in the context
tree and visible in the **display tree**.

**Display tree** (correction, see "Needs a decision" 3):
The tree in which the path from a root to an **occurrence** is what the
user sees above it (`DisplayTree`). It has the **context tree's**
occurrences, plus the **compact boundaries**, each placed under the
occurrence its context continues from, so the entries before a compaction
stay above it. It leaves out the **hidden** occurrences.
_Avoid_: transcript tree, view tree, session tree

**Hidden** (display tree):
An **occurrence** the **display tree** leaves out because an ancestor
already shows the same entry: the leading **relinked occurrences** of a
**compact boundary** that repeat the path it continues from, and a
boundary with no summary whose list matched (`DisplayTreeBuilder.hidden`,
`matchPreservedList`). This is not an **element** hidden by its level.
_Avoid_: invisible, collapsed

**Nearest visible node**:
The **display tree** occurrence that stands for a given occurrence: the
occurrence itself, or its nearest ancestor that is not **hidden**
(`DisplayTree.nearestVisibleNode`).
_Avoid_: nearest display ancestor, visible row, X' (session-views.md
uses X' for a different thing: the nearest ancestor that is not
**display-only**)

**Display path** (small correction):
The path in the **display tree** from a root to the **nearest visible
node** of the context tree's leaf (`SessionTree.pathToLeaf`): the
**occurrences** the transcript shows, in order.
_Avoid_: history (for this path), transcript path, branch

**Rolling builder**:
A tree builder that is pushed one **entry** at a time, in file order, and
only ever extends its tree: `SessionTreeBuilder`, `ContextTreeBuilder`,
`DisplayTreeBuilder`. The tree it holds after any prefix equals the tree
built from that prefix at once.
_Avoid_: rolling tree, rolling view, incremental builder

**Session tree**:
See "Needs a decision" 1. Proposed: one session's entries and its three
trees as the TUI holds them (`SessionTree`, one per session id in
`SessionTrees`). Under this proposal the drawn tree is "the display
tree", and `SessionTreeBuilder` is misnamed.

### The loader

**Loader**:
Claude Code's code that turns a **session file** into the **context** on
resume. clauctl does not run it. The **context tree** reproduces its
result, and `relink.ts` and `ToolGroupLinearizer` mirror its rules.
_Avoid_: load pipeline, session loader, loading model

**Cut**:
The **loader's** removal of every **entry** whose last copy in the file
precedes the last **compact boundary** and that the boundary does not
preserve (`deleted` in `loadedContext`). No clauctl tree cuts: the **full
tree** keeps every occurrence. "Cut" is also on the _Avoid_ line of
**Seed**; that is a different sense.

**Loader oracle**:
clauctl's reproduction of the **loader**, `loadedContext`
(`src/loader-oracle/`). It is used only to check the **context tree**
(`context-check.ts`), never by product code.
_Avoid_: fidelity oracle, loader model, loader reproduction, loaded
context (for the function's role)

### Changing the context

**`set-context`**:
The request that replaces the **context**: the daemon appends a **compact
boundary** whose **preserved entries** are the requested list (and a
**compaction summary** if asked), then restarts the `Query` on the file
(`createSetContextHandler`). It is the only request that restarts the
`Query`.
_Avoid_: context surgery, splice, reshape

**Rewind**:
A `set-context` whose list is `contextAt(rewindTo)` for an **occurrence**
`rewindTo`, optionally followed by appended entries
(`SetContextRequest.rewindTo`). The context becomes what it was with that
occurrence as the tip.
_Avoid_: setting the leaf, navigate

### Messages

**Message** (as in `--type messages`, `format messages`):
One `MessageRecord`: a user or assistant **entry** in the SDK's
`SessionMessage` shape, or a control record for a change between entries
(`MessageProjector` in `src/core/session/messages.ts`). Meta and
sidechain entries give no message. It is a display projection of the
entries, not the **context**.
_Avoid_: message (for an **entry**, an **event** or an **API message**)

**API message**:
One element of the `messages` array of a request to the Anthropic API, as
`toApiMessages` derives it from a **context** (`ApiMessage`). Several
entries can merge into one API message, and an entry can contribute
nothing. `format api-request` shows them.
_Avoid_: wire message, message (alone)

Note: the code also says "API message" for the assistant response
identified by `message.id` (`apiMessageIdOf`, "API message group"). See
"Needs a decision" 7.

### Transcript (addition)

Resolved boundary: leave out as a glossary term. It is one debugging
setting (`showResolvedBoundary`) that draws a rule between the
**resolved part** and the **pending part**. Its three names need
reconciling (see "Needs a decision" 8).

## Lookup notes

"Steps" counts files opened or searches run after the first place.

<!-- dprint-ignore -->
| Term                                    | First place tried                                | Found there?                                                                             | Extra steps | Where it is                                                                                                                     | Code and docs agree?                                                                                                                    |
| --------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| session file                            | `src/core/session/file.ts` header                | Partly: header calls it "the session transcript jsonl"; `sessionFilePath` gives the path | 1           | `file.ts` `sessionFilePath`; `docs/session-views.md` "1."                                                                       | Yes on the thing. No on the name: six names in use.                                                                                     |
| session, session id                     | `src/core/ids.ts` `SessionId`                    | Yes: "The id of a session: the name of its file"                                         | 1           | `ids.ts:21`; `docs/architecture.md` "Agent id ≠ session id"                                                                     | Yes                                                                                                                                     |
| full tree                               | `src/core/tree/build-tree.ts`                    | Yes                                                                                      | 0           | `FullTree`, `SessionTreeBuilder` doc comments                                                                                   | Yes. Docs say "full occurrence tree" once; code says "full tree".                                                                       |
| session tree                            | README 107                                       | No definition                                                                            | 4           | `SessionTree` in `src/tui/session-trees/session-trees.ts`; drawn tree in `src/format/tree.ts` and `interactive-mode.ts:900-912` | No: three meanings.                                                                                                                     |
| occurrence                              | `src/core/tree/nodes.ts`                         | Yes, as `TreeNodeRef`: "Identifies one tree occurrence"                                  | 0           | `nodes.ts:20-26`                                                                                                                | No living doc defines it. Code is consistent in `core/tree`, but `entry-stream.ts` and `file.ts` use "occurrence" for a copy of a line. |
| tree node                               | `nodes.ts`                                       | No such term; the types are `TreeNodeRef`, `TreeNodeStr`                                 | 0           | —                                                                                                                               | "node" is the merge's word in the glossary; the tree types use it too.                                                                  |
| context, `contextAt`                    | `src/core/tree/context-tree.ts`                  | Yes                                                                                      | 0           | `ContextTree.contextAt`                                                                                                         | Yes                                                                                                                                     |
| context predecessor                     | `context-tree.ts`                                | Yes, twice, differently                                                                  | 0           | file comment line 3; `nonExcludedPredecessor` line 68                                                                           | No: see decision 5.                                                                                                                     |
| excluded                                | `context-tree.ts`                                | Yes                                                                                      | 1           | `ContextTree.excludedIds`; `ToolGroupLinearizer.excludedAtEnd`                                                                  | Mostly. session-views.md omits that display-only entries are excluded too.                                                              |
| parallel tool group, linearization      | `src/core/tree/tool-group-linearizer.ts`         | Yes                                                                                      | 0           | file comment; session-views.md footnote `groups`                                                                                | Yes                                                                                                                                     |
| compact boundary                        | `src/core/tree/relink.ts`                        | Yes                                                                                      | 0           | `CompactBoundary`, `compactBoundaryOf`                                                                                          | Yes                                                                                                                                     |
| compaction summary                      | `relink.ts`                                      | No                                                                                       | 2           | `buildBoundaryEntries` in `set-context.ts`; `transcript.ts` header                                                              | Yes. No definition anywhere, only uses.                                                                                                 |
| preserved entries                       | `relink.ts`                                      | Yes, as `preservedMessages.uuids`                                                        | 0           | `CompactBoundary`; `normalizePreservedUuids`                                                                                    | Yes. No doc uses "preserved entries"; code says "preserved uuids" and "preserved list".                                                 |
| relink, relinked occurrence             | `relink.ts`                                      | Yes                                                                                      | 0           | `relink.ts` header, `effectiveParent`, `parentOfPreserved`                                                                      | Yes. Docs use the word without defining it.                                                                                             |
| cut                                     | `relink.ts`                                      | No                                                                                       | 2           | `src/loader-oracle/loaded-context.ts:383` (`deleted`)                                                                           | Not defined in a living doc. protocol.md 93 and session-views.md 91 use it.                                                             |
| display-only                            | `docs/session-views.md`                          | Yes                                                                                      | 1           | session-views.md 38; `ToolGroupLinearizer.push` / `isRefusalRow`                                                                | Partly: see decision 6.                                                                                                                 |
| hidden                                  | `src/core/tree/display-tree.ts`                  | Yes                                                                                      | 0           | `DisplayTreeBuilder.hidden`, `place`                                                                                            | Yes. session-views.md 36 describes it without naming the term.                                                                          |
| nearest visible node                    | `display-tree.ts`                                | Yes                                                                                      | 0           | `DisplayTree.nearestVisibleNode`                                                                                                | Not in any doc.                                                                                                                         |
| rolling builder                         | `docs/session-views.md` "How the views are kept" | Yes                                                                                      | 0           | session-views.md 44-50                                                                                                          | Yes                                                                                                                                     |
| `set-context`                           | `src/core/protocol-server/set-context.ts`        | Yes                                                                                      | 0           | file header; `createSetContextHandler`; protocol.md 277                                                                         | Yes                                                                                                                                     |
| rewind                                  | `set-context.ts`                                 | Yes                                                                                      | 1           | `SetContextRequest` in `src/core/protocol/messages.ts:193`; `set-context.ts:364-380`                                            | Yes                                                                                                                                     |
| loader                                  | `src/loader-oracle/AGENTS.md`                    | Partly                                                                                   | 1           | `loaded-context.ts` header (stages 1 to 4)                                                                                      | Yes. The stages are specified only in `docs/derisk/compact-boundary-injection/FINDINGS.md`.                                             |
| loader oracle                           | `src/loader-oracle/AGENTS.md`                    | Yes                                                                                      | 0           | AGENTS.md; `loadedContext` doc comment                                                                                          | Yes                                                                                                                                     |
| messages vs entries                     | README "Messages vs entries"                     | Yes, loosely                                                                             | 2           | `src/core/session/messages.ts` (`MessageRecord`); `entryToSessionMessage` in `file.ts`                                          | No: see decision 9.                                                                                                                     |
| api message, `toApiMessages`            | `src/core/api-messages/to-api-messages.ts`       | Yes                                                                                      | 0           | `ApiMessage`, `toApiMessages`                                                                                                   | Not in a living doc except one mention in `claude-agent-sdk.md`. Second sense in code.                                                  |
| sidecar entry                           | `docs/stream-merging.md` table                   | Yes (a row)                                                                              | 1           | stream-merging.md 65; protocol.md 117                                                                                           | The code never says "sidecar" (0 uses); it says "uuid-less".                                                                            |
| sidechain                               | `src/core/session/file.ts`                       | No definition                                                                            | 2           | only uses of `isSidechain`                                                                                                      | Could not verify what sets it.                                                                                                          |
| subagent traffic                        | `src/core/agent-state/stream-classification.ts`  | Yes                                                                                      | 0           | `isSubagentTraffic`                                                                                                             | Yes                                                                                                                                     |
| synthetic assistant, resume turn closer | `src/core/session/entry-predicates.ts`           | Yes                                                                                      | 0           | `SyntheticAssistantKind`                                                                                                        | Yes (stream-merging.md 53-54)                                                                                                           |
| resolved boundary                       | `src/core/settings.ts`                           | Yes                                                                                      | 1           | `ClauctlSettings.showResolvedBoundary`; `src/tui/components/pending-boundary.ts`                                                | Yes on behaviour. Three names.                                                                                                          |
| Context tree (existing)                 | `context-tree.ts`                                | —                                                                                        | 0           | —                                                                                                                               | Entry is imprecise: decision 4.                                                                                                         |
| Display tree (existing)                 | `display-tree.ts`                                | —                                                                                        | 0           | —                                                                                                                               | Entry is incomplete and partly wrong: decision 3.                                                                                       |
| Display path (existing)                 | `session-trees.ts`                               | —                                                                                        | 0           | `SessionTree.pathToLeaf`                                                                                                        | Nearly right: "the leaf" should be the leaf's nearest visible node.                                                                     |

## Hard to find

- **Session tree.** README uses it as if defined. Finding what `/tree`
  draws took four steps: `tree-lines.ts`, `tree-selector.ts`,
  `interactive-mode.ts`, `format/tree.ts`. The answer (the display tree,
  filtered again by presentation level) is stated in no living doc.
- **Occurrence.** The code defines it only through `TreeNodeRef`'s doc
  comment. session-views.md, protocol.md and `src/core/tree/AGENTS.md`
  use it with no definition. A newcomer starting from the docs has no
  pointer to `nodes.ts`.
- **Cut.** Used in protocol.md 93 and session-views.md 91. The only
  definition is a one-line comment on a local function inside the loader
  oracle. The full description is in
  `docs/derisk/compact-boundary-injection/FINDINGS.md`, which is not a
  living place.
- **Loader stages.** `loaded-context.ts` lists stages 1 to 4 by name. What
  each does is specified only in the derisk findings and in
  `docs/specs/session-tree.md`.
- **Compaction summary.** No definition anywhere. I inferred it from
  `buildBoundaryEntries` and the `transcript.ts` header.
- **Display rules.** `DisplayTreeBuilder` says "Display rules in
  docs/specs/context-tree.md". The rules for where a boundary goes and
  what is hidden live only in that closed spec and in the code of
  `place`. `matchPreservedList` says the same: "matching details in
  docs/specs/context-tree.md".
- **Full-tree edge cases.** `SessionTreeBuilder`'s doc comment sends the
  reader to `docs/specs/session-tree.md` for last-wins boundaries,
  first-wins duplicates and dangling anchors.
- **Sidechain.** No definition in code or docs. `isSidechain` is only
  tested. I could not find what writes it into the tracked file.
- **Messages (README sense).** README says what a message is in eight
  words. The projection is in `src/core/session/messages.ts`, whose header
  points to a spec. The filter that decides which entries give a message
  is in a third file (`entryToSessionMessage` in `file.ts`).
- **Anchor.** Three living docs say "awaits its anchor". The definition is
  the field `preservedMessages.anchorUuid` in `relink.ts` and the line
  `anchorUuid: summaryEntryId ?? boundaryEntryId` in `set-context.ts`.
- **Context predecessor.** Found at once, but with two meanings in one
  file.

## Needs a decision

1. **"Session tree" has three meanings.** Counts in `src` (non-test):
   about 15 uses.
   - The full tree: `context-tree.ts:5` "the session tree (the file
     view)"; the builder is named `SessionTreeBuilder`.
   - The tree that is drawn: README 107 "`/tree` draws the session tree";
     `tree-lines.ts:2` "The session tree's rows"; `src/view/AGENTS.md:8`.
     The drawn tree is the display tree (`interactive-mode.ts:908` passes
     `fileSessionTree.displayTree`; `format/tree.ts` uses `toDisplayTree`
     unless `--full-tree`), with rows that show no element removed
     (`treeLines`).
   - The TUI holder of entries and all three trees: `SessionTree`.
     Proposal: keep "session tree" for the holder only. Say "full tree" and
     "display tree" for the other two. Rename `SessionTreeBuilder` to
     `FullTreeBuilder`. README could say "`/tree` draws the session's tree".

2. **"Session file" versus the other names.** Counts (living docs / `src`,
   case-insensitive): session file 24 / 33; session transcript 3 / 1;
   transcript jsonl 3 / 1; session jsonl 3 / 4; "the log" 3 / 17 (most
   `src` hits are other logs); jsonl file 3 / 0. "Session file" is
   established. "Transcript" must go from these uses, because the
   glossary's Transcript group means what the TUI draws. The header of
   `src/core/session/file.ts` itself says "The session transcript jsonl".
   `architecture.md` 69 "the transcript leaf" and the prompt-visibility
   invariant's "or the transcript" are the same problem.

3. **The Display tree entry contradicts the code.** Glossary:
   "the **context tree**, plus the history before a compact boundary and
   the display-only entries" (`docs/glossary.md:147-150`). Code:
   - Display-only entries are already in the context tree. They are
     marked excluded, not absent: `context-tree.ts:239-241`
     `if (groupRow.displayOnly) { this.excludedIds.add(ref.entryId); }`
     followed by `this.parentMap.set(id, parent)`. The display tree adds
     nothing for them. `DisplayTreeBuilder.place` throws for any
     non-boundary occurrence the context tree lacks
     (`display-tree.ts:117-121`).
   - What the display tree adds is the compact boundary occurrences
     ("boundary rows re-inserted", `display-tree.ts:2-3`) and the edge
     from a boundary to the occurrence its context continues from
     (`match.branchPoint`).
   - It also removes occurrences: `display-tree.ts:27` "Visible rows
     only"; the hidden set is the matched prefix of a boundary's relinked
     occurrences and a matched boundary with no summary (lines 154-168).
     Corrected wording is in the drafts.

4. **The Context tree entry says "entry" where the code has
   occurrences.** Glossary: "each **entry's** path from the root is the
   context" (`docs/glossary.md:143-144`). An entry preserved by a boundary
   has several occurrences with different paths
   (`ContextTree.occurrencesOf`). Compact boundaries have no place in the
   tree (`context-tree.ts:263-266`). Excluded entries are on the path and
   left out of the context (`contextAt`, lines 93-96). Corrected wording
   is in the drafts.

5. **"Context predecessor" means two things in one file.**
   - `context-tree.ts:2-4`: "every occurrence except boundary rows, each
     under its context predecessor". Here it is the tree parent, which
     may be excluded. session-views.md 24 repeats this.
   - `context-tree.ts:68`: "The context predecessor of `id`: its nearest
     non-excluded ancestor."
     Proposal: "context parent" for the edge, "context predecessor" for the
     nearest non-excluded ancestor.

6. **session-views.md contradicts the code, and itself, on the context
   tree's contents.**
   - Line 36: "in the context tree a compaction boundary is always a
     root". Line 24 of the same doc: "every full-tree occurrence except
     boundary rows". The code agrees with line 24: a boundary is not
     placed (`context-tree.ts:263-266`), and an occurrence whose full-tree
     parent is a boundary becomes a root (lines 267-272).
   - Line 38: display-only rows "lie on no context path". In the code
     they are in the context tree's parent map and later occurrences of
     the group hang under them (`tool-group-linearizer.ts:79-82` sets
     `lastRow` to the refusal row). They are left out by `contextAt`
     because they are excluded. "They are in no context" is true; "on no
     context path" is not.
   - Line 40 defines X' as the nearest ancestor that is not display-only.
     The code has no such function under that name. The same walk exists
     as `nonExcludedPredecessor`, which skips every excluded entry, not
     only display-only ones. I could not verify that the stated property
     holds with "not display-only" rather than "not excluded".

7. **"Occurrence" and "API message" each have a second sense in code.**
   - Occurrence: a place in a tree (`core/tree`, about 140 uses) and a
     copy of a line in the file (`entry-stream.ts:10` "uuid-less
     occurrences are always retained", `file.ts:348` "the FIRST occurrence
     wins"). Proposal: say "copy" for the second.
   - API message: an element of the request's `messages` array
     (`ApiMessage`) and an assistant response identified by `message.id`
     (`apiMessageIdOf`; "API message group" in `context-tree.ts:35`).
     About 28 non-test uses across both. Proposal: "API response" or
     "response" for the second.

8. **Three "hidden", two "excluded", two "boundary", two "node".**
   - Hidden: an occurrence left out of the display tree
     (`DisplayTreeBuilder.hidden`); an element at level `hidden`
     (`src/view`); a row of the drawn tree with no shown element
     (`treeLines`: "hidden rows' children re-attached to their nearest
     visible ancestor"). The drafts qualify the first.
   - Excluded: context tree versus stream. The drafts qualify both.
   - Boundary: compact boundary versus `showResolvedBoundary`. The
     component behind the setting is `PendingBoundaryComponent`, and
     session-views.md 79 calls it "the seam". One name is needed; "rule
     between the resolved and pending parts" is what the code comment
     says.
   - Node: the glossary's **Node** is a merge node. `TreeNodeRef`,
     `TreeNodeStr`, `FullTree.nodes` and `nearestVisibleNode` use "node"
     for an occurrence. Either rename the types toward "occurrence"
     (`OccurrenceRef`), or accept "tree node" as the type-level word and
     "occurrence" as the prose word. Counts in `src`: `TreeNodeRef` 200,
     "occurrence" 146, "tree node" 4.

9. **README's definition of "messages" contradicts the code.**
   README 235: "_messages_ (the conversation units the model sees)".
   `src/core/session/file.ts:58-59`: "The SDK's entry→SessionMessage
   mapping (user/assistant only; isMeta/isSidechain excluded".
   protocol.md 88-90 says the same shape "drops the `isMeta` entries the
   assistant does see" and omits attachments. So a message is a display
   projection, and what the model sees is the context and its API
   messages. README should say "the conversation as a reader follows it"
   or similar.

10. **"Rows" for occurrences.** The tree code says "row" for an
    occurrence throughout ("boundary rows", "relinked row", "group
    rows", "visible rows"). The glossary lists "row" under _Avoid_ for an
    entry, and `src/view` has "entry row" as its own concept. Counts in
    `src`: "boundary row" 10. Decide whether "row" is allowed for an
    occurrence of a drawn tree only.

11. **Compact boundary spelling.** Living docs / `src`: "compact boundary"
    4 / 4; "compaction boundary" 3 / 1; "compact-boundary" 3 / 21 (mostly
    the derisk directory name). The SDK subtype is `compact_boundary`.
    Proposal: "compact boundary".
