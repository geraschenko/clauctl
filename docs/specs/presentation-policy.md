# Spec: presentation policy — one per-kind level for the TUI, `format` and the tree

> Status: **overview; stage specs to be written under
> docs/specs/presentation-policy/ as each stage starts.** Derisked with
> Anton 2026-10-12 (task 9f746fa4). Related:
> docs/follow-ups/click-to-expand.md (expansion levels).
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

This is an overview: it fixes the decisions made so far and the
implementation order. Details not settled here are settled in the stage
specs, informed by the stages before them.

# SPEC

## Problem

What a transcript element shows is decided in several unrelated places,
and `format` does not share the TUI's tool rendering:

- Outside coalesced runs, `format messages`/`format events` print a tool call as
  `[tool:Name {json…}]` and every result as `[Name:ok N lines, B bytes]`
  (src/format/sdk-message.ts), so a reader cannot see, e.g.,
  AskUserQuestion's questions or answers.
- When `prompt` stops on an AskUserQuestion ask, its pending-ask line
  (`askDetail` in src/format/events.ts) prints the arguments as
  truncated JSON. A CLI-only user cannot see the questions or options
  they must answer with `clauctl permission-response`.
- `format tree --filter all` shows AskUserQuestion's call as a bare
  `[AskUserQuestion]` (its header is undefined without a result) and every
  result as `Name: ok` (the tree tracks only call id → tool name).
- Visibility and detail are decided separately by `--tool-results`, the
  tree's `--filter` sets, `READ_ONLY_TOOLS`, `isCoalescableAssistant`
  (src/format/messages.ts), and the TUI's two toggles (ctrl+o, ctrl+t).
  `--filter` mixes element visibility with tree choice (`raw`), and no
  setting shows what the TUI shows.

## Decisions

### Levels and the policy

Every element has a **presentation level**:

```ts
type ExpansionLevel =
  | "hidden"
  | "coalesced"
  | "one-line"
  | "collapsed"
  | "expanded";
```

- hidden: not shown. Element views take `ShownLevel = Exclude<ExpansionLevel,
  "hidden">`: a host skips a hidden element.
- coalesced: one clause in a coalesced line, together with consecutive
  coalesced elements. A coalesced element outside a run (alone, or its
  view declines a clause) renders at one-line.
- one-line: the element's header alone, on its own line; never part of a
  run.
- collapsed: header plus the collapsed body.
- expanded: header plus the expanded body.

A **presentation policy** maps each element kind to a level. Sources
apply in order: built-in default, settings file, then each `--show` flag
as its own source. A later source's match wins over an earlier one's,
whatever their specificity; within one source the most specific rule
wins: exact (`tool:Read`, `attachment:file`), then family (`tool:*`,
`attachment:*`), then `*`. So `--show '*=collapsed'` overrides the
default `tool:Read=coalesced`, and `--show '*=hidden' --show tool:Bash=collapsed`
shows only Bash.

Kinds:

- one per element kind (`ElementKind`,
  src/view/element-view/element-kind.ts): prompt, slash command, slash
  command output, bash input, bash output, assistant text,
  thinking, compact summary; their string forms are settled in stage 3;
- `tool:<Name>` for every tool in `toolViews`
  (tool-view/tool-view-for.ts) and every read-only tool (coalesced by
  default, so the default policy takes over from `READ_ONLY_TOOLS`), plus
  `tool:*`. A call and its result are one `tool:<Name>` element;
- `attachment:<type>` for every type in the attachment-view registry
  (attachment-view/attachment-view-for.ts), plus `attachment:*`. An
  attachment the CLI renders to nothing gets its level from its kind like
  any other.

The entry's kind comes from the one classification, `entryContent`
(src/view/entry-content.ts); it is not computed a second
time.

**Absorption.** Some entries absorb others: a tool call absorbs its
result and the hook context that names it; a user turn absorbs a steered
prompt's `queued_command` attachment. An absorbed entry takes its
absorbing entry's kind, so one kind names both (`tool:Bash` is the call
and its result). The TUI combines them into one component, whose level
the absorbing entry's kind sets. The tree keeps the absorbed entry as its
own row, which inherits hiding from the absorbing entry. Hook context is
always shown with its tool, and a tool holding hook context never
coalesces: it is (usually) what the user typed approving or rejecting the
call (Anton, 2026-10-16; a deliberate exception to settable levels). Elements with no
entry (the streaming partial, banners, failed-turn notices) are the
TUI's only additions; every other element is an entry.

The built-in default is detailed: read-only tools coalesced, most tools
collapsed, a few expanded (Edit, Write). Named presets exist; `--show` selects
one. The conversation preset (stage 3) shows `tool:AskUserQuestion`, both the
call and its result, alongside prompts and assistant text: it is a turn of
the conversation (see AskUserQuestion below).

### Flags

- `--show <kind>=<level>`, repeatable, applied in order:
  `--show 'attachment:*=hidden' --show tool:Edit=coalesced`. `--show
  '*=collapsed'` shows everything (the common `format tree` case). A
  preset is selectable through `--show` (syntax: stage 3).
- `--show` replaces `--tool-results` and the tree's element filters.
- `--full-tree` selects the full tree (every occurrence, linked by the
  file's `parentUuid`s and boundary relinks) instead of the display
  tree; this is the tree choice `--filter raw` makes today.

### Consumers

The TUI transcript, interactive `/tree`, `format messages`, `format
events`, `format entries`, `format tree`, and `prompt`/`tail` output
(through the message formatter). `format api-request` is excluded: it
renders the wire, not a presentation. The messages path never sees
attachments (`MessageProjector` drops them), so attachment kinds matter
to the TUI, the tree and `format entries`. Tree and entries are
one-line sinks: they show the one-line form at every visible level.

### ToolView

```ts
interface ToolHeader {
  readonly name?: string;
  readonly description?: string;
  readonly arg?: string;
  /** Short result-derived outcome (Edit's "+3 -1", "error: <first line>");
   *  absent while pending. */
  readonly outcome?: string;
}


interface ToolBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for a collapsed error result);
   *  "plain": unstyled (Edit's diff). */
  readonly kind: "result" | "plain";
  /** Conversation text (AskUserQuestion's answers and notes): sinks never
   *  cut it. */
  readonly isConversation?: true;
}

interface ToolRendering {
  readonly header: ToolHeader;
  readonly body: readonly ToolBlock[];
  /** The next level shows something this one does not; the TUI's expand
   *  hint follows it. */
  readonly nextLevelShowsMore: boolean;
}

interface ToolView<A> {
  render(
    args: A,
    level: ShownLevel,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolRendering;
  /** The TUI hides the call while its dialog presents it; `format`
   *  ignores this. */
  readonly hiddenWhilePending?: true;
  headerLink?(args: A): string | undefined;
}
```

- One `render` returns a level's header, body and `nextLevelShowsMore`
  together, so the hint cannot disagree with what the levels show.
  "one-line" has an empty body: given a result, its header summarizes the
  result (the tree's result rows); otherwise it is the call's header.
  "coalesced" adds the call's clause ("read 2 files"), or declines with
  another level's rendering (stage 2's `CoalescedClause`).
- Hiding a pending AskUserQuestion is TUI behaviour, published as
  `hiddenWhilePending`.
- By convention, the expanded body carries every piece of information the
  collapsed body does (not necessarily as a text prefix: the collapsed
  body may hold a stand-in such as `Read 42 lines` that the expanded body
  replaces with the content). The generic expanded form (JSON args plus
  full content) is `defaultToolView`'s; views that want the generic rule
  delegate to it.
- The TUI owns the expand hint: shown when `nextLevelShowsMore` or when it
  cut a line to the width (stage-1.5 spec, Q4/Q8/Q9).
- Edit's collapsed body is its outcome (`Added 11 lines, removed 1
  line`); the diff is expanded only, and Edit defaults to expanded. Its
  expanded form no longer shows the JSON arguments: the TUI is for
  reading, and the entry or session file has the exact arguments.
  Write follows Edit: its preview is expanded only, and Write defaults
  to expanded (both from stage 3).
- `format` keeps what it shows today: a call without a view still shows
  its identifying arguments, and an error result says so in plain text.
- The one-line header (name, description, arg, outcome) is a call's
  coalesced clause and its tree line; one shared function renders it.
- `EntryView` changes with it: tool-call and tool-result summaries come
  from the one-line header, which needs call id → {name, input} instead
  of call id → name.

### AttachmentView

`AttachmentView` mirrors `ToolView`: `render(payload, wireTexts, level,
context)` returns a `ViewRendering<string>` whose header is

`<type>: <summary>` and whose body is the attachment's wire texts
(`wireTextRendering`, stage 3.5). A per-type body (e.g. `file`'s
expanded body is the full file) is a later pass over every attachment
type.

### AskUserQuestion

AskUserQuestion is closer to a conversational turn than to a tool call.

- Collapsed shows every question in full, its option labels, and once
  answered the answers and everything the user typed (notes, free text).
  Expanded adds the option descriptions and previews.
- The pending collapsed body has enough to answer: the questions and
  option labels. With the tool use id, it is what `prompt` shows when it
  stops on the ask.
- Its header carries the questions, e.g. `AskUserQuestion(3)` with arg
  `· … · … · …`; the resolved header's outcome carries the answers.
  The tree line only needs to identify the entry.

### `format` output

- `format messages` and `format events` render calls and results
  through the views: the result block is the header plus the body at its
  level, multi-line, as in the TUI. `format entries` and the tree use the
  one-line form.
- The output is append-only. A call block renders without a result and
  the result block later with one. AskUserQuestion's call is never held
  back (see Non-goals).
- A run's line merges the views' clauses, as the TUI's does (stage 4):
  `format` shows what a TUI user sees, so missing detail is fixed in the
  views for both.

### Tree

- Every element kind can be shown, coalesced or hidden through `--show`.
- Folded entries render as one **fold line** (stage 4): the glyph `⋮`
  (several entries collapsed vertically into one line), the fold text,
  and the run's first uuid. A run spans only a straight chain; a fork or
  merge point ends it.

### TUI and settings

- Folds become a level (stage 5): "expand folds" (coalesced → collapsed) is a
  separate action from ctrl+o (everything expanded). A user who folds
  Edit sees, e.g., `Read 3 files, Edited 2 files`. Collapsed Edit shows
  its header and `⤷  Added 11 lines, removed 1 line` without the diff.
- The settings file holds the user's policy. `/settings` opens it in the
  editor, like `/keybindings`, with a `default_settings` field listing
  every default the user can override.

## Success criteria

1. `format messages`/`events` render every tool through its `ToolView`;
   `sdk-message.ts` keeps no tool-result rendering of its own.
2. A CLI-only user can answer an AskUserQuestion from `prompt`'s output:
   the tool use id, every question, and every option label are visible.
3. `format tree --show '*=collapsed'` shows every occurrence in the
   selected tree (`--full-tree` selects the full tree); AskUserQuestion's
   call and result lines identify the call.
4. The TUI, `format` and the tree take every visibility and detail
   decision from one policy.
5. The TUI's rendering is unchanged except: a tool's expanded form comes
   from its view (AskUserQuestion's adds option descriptions and
   previews; Edit's is its diff, without the JSON arguments). Each stage spec lists any further intended difference.
6. Each stage pins the Claude Code behaviour it newly relies on in
   `tests/sdk/` or `scripts/tui-parity/` (AGENTS.md).

## Implementation order

Each stage gets its own spec under docs/specs/presentation-policy/,
written when the stage starts.

1. **Views.** The `ToolView` and `EntryView` changes above; the shared
   one-line header; tree call tracking (id → {name, input});
   `format messages`/`events` and the pending-ask line through the views;
   AskUserQuestion as a turn; the `AttachmentView` change. Until stage 3,
   `--tool-results summary` and `full` map to collapsed and expanded, and
   `none` is removed.
   1.5. **Level-aware views.** `ToolView.render(args, level, ctx, result)`
   returns header, body and `nextLevelShowsMore` together over
   `"one-line" | "collapsed" | "expanded"`; the TUI owns the expand hint;
   budgeted one-line headers; tree result rows summarize the result
   (presentation-policy/stage-1.5-level-aware-views.md).
2. **Level-aware entry views.** Every entry renders at `"one-line" |
   "collapsed" | "expanded"` the way `ToolView.render` does, so any kind
   can take any level once the policy exists. `ExpansionLevel` moves up to
   src/view/entry-view/. `AttachmentView` gains a body for every
   attachment type.
   One entry classification, returning the entry's blocks and kind,
   replaces `entryViewFor`'s rendering and the TUI's
   `entryToSessionMessage` path. The TUI transcript renders entries
   through these views; `format messages` renders at levels like the TUI.
   `coalesced` and `hidden` join `ExpansionLevel`; views give coalesced
   clauses, and the TUI's fold runs come from the levels of typed
   `ElementKind`s (presentation-policy/stage-2-level-aware-entry-views.md).
3. **Policy.** The policy and its lookup, kind patterns and their string
   forms, the remaining kinds, the
   default and presets, `--show`, `--full-tree`. Run membership in `format
   messages` becomes "the element's level is coalesced or one-line" (run lines keep
   their text); an explicit collapsed or expanded level takes an element out of
   runs. Edit's diff and Write's preview become expanded-only, with
   Edit and Write defaulting to expanded.
4. **Folds.** Runs from the views' clauses in every sink: 4a in
   `format messages`/`events` (their own run code goes), 4b as tree fold
   rows (presentation-policy/stage-4-folds.md).
5. **Toggles.** The TUI's toggles as policy edits: ctrl+o and
   ctrl+shift+o one level step, ctrl+t for thinking, and "expand folds"
   (coalesced → collapsed) as its own action.
6. **Settings.** The settings file's policy and `/settings`.

## Non-goals

- A third "fully expanded" level. Collapsed and expanded suffice.
- Holding AskUserQuestion's call back to join it with its result in
  `format messages`. `prompt` stops while the call is pending, so the
  call must print immediately.
- Making the tree's AskUserQuestion lines complete. They identify the
  entry; the interactive `/tree` will expand an entry in place
  (right/left), which is out of scope here.

# IMPLEMENTATION IDEAS

- Today's coalescing (`MessageFormatter`) joins a call and its result by
  holding the run back until something that can't join arrives or
  `end()`. Results join only when non-error and their calls are in the
  run. Stage 3 builds on this.
- Open for stage 1: whether AskUserQuestion's call line repeats the
  questions that its body lists below it (truncated line, complete body),
  or drops the arg when a body follows.
- Open for stage 3: the exact kind names; preset names and syntax; how a
  policy applies to a tree entry in practice (one CLI content block per
  assistant entry makes most entries one element).
- Open for stage 3: who owns the level of content rendered inside a tool
  (a subagent's nested transcript; hook context is settled under
  Absorption).
- Stage 2 derisk with Anton (2026-10-13), agreed so far:
  - Policy levels become five: `hidden | coalesced | one-line | collapsed
    | expanded` ("folded" renamed "coalesced", the messages.ts term).
    one-line: the element's header alone on its own line; coalesced:
    a clause merged with coalesced neighbours. A run is a sequence of
    consecutive compact (coalesced or one-line) elements; this is what
    `format messages` does with Bash today (its own `command (3L, 45B)`
    line inside a run). `ExpansionLevel` (`one-line | collapsed |
    expanded`) stays the render argument and moves to
    src/format/entry-view/. Stage 4 renames the TUI's fold vocabulary
    (`fold-run.ts`, fold line, "expand folds", `foldLabel` →
    `coalescedLabel`). Superseded 2026-10-16 (stage 2 spec, WORK LOG):
    the five levels are `ExpansionLevel`, and stage 2 renames the
    vocabulary.
  - Default `tool:Bash=collapsed` (the TUI's form); per-sink preset
    defaults (TUI vs `format`) stay a stage 3 option.
  - Sinks: the TUI transcript renders through the level-aware views;
    `format messages` supports every level and the same `--show`;
    `format entries` is one-line and shows everything; `format tree` and
    `/tree` are one-line but honour hiding (enables interactive per-entry
    expansion later). `--filter` stays until stage 3.
  - Not MessageRecord: `entryToSessionMessage`/`MessageProjector` drop
    isMeta and sidechain (subagent) entries, attachments (incl.
    queued_command prompts, hook context), `isCompactSummary`,
    `parentUuid`, non-boundary system entries.
  - Survey (2026-10-14): the pieces already exist: `RenderBlock`
    (text/thinking/toolCall, from `renderAssistant`), `RenderToolResult`
    (`toolResultsOf`), `UserTurnView` (`userTurnViews`), attachment
    payloads. The TUI's `Transcript.appendEntry` already renders entries
    through them: inline special cases (compact boundary/summary, hook
    context, queued_command, local_command), then the lossy
    `entryToSessionMessage` into the live-SDK path. The tree's
    `EntryView` bypasses them and reads raw content blocks
    (`assistantSummary` joins one-line parts with spaces; a result entry
    shows its first, or first failed, result). `RenderAssistant` stays
    (minor: drops redacted thinking and server tool blocks; pi-ai stop
    reasons).
  - Direction (Anton agreed): one entry classification returning data
    (the entry's blocks and its kind) replaces both `entryViewFor`'s
    per-entry rendering and `appendEntry`'s special cases plus
    `entryToSessionMessage` in the TUI (make the change easy; widening
    stage 2 is accepted). Live SDK messages reach the same block types
    through today's functions. Block views render at a level; a tree row
    is an entry's blocks at one-line; a TUI component is its absorbing
    entry's blocks plus what it absorbed (Decisions: Absorption).
  - Views never know their sink: blocks carry semantic kinds (e.g.
    `"markdown"` for assistant text); the TUI renders markdown, `format`
    prints it, like width truncation. Open: entry blocks share `ToolBlock`
    or get their own type.
  - Edit/Write expanded-only and their expanded defaults: stage 3.
  - Toggles (stage 5): Anton's idea, ctrl+o "one step more expanded" and
    ctrl+shift+o "one step more collapsed", a view-time shift over the
    policy along coalesced → one-line → collapsed → expanded (hidden
    stays hidden). Caveat: legacy terminals send ctrl+shift+o as ctrl+o;
    it needs the kitty keyboard protocol (check pi-tui's support).
    ctrl+t toggles thinking coalesced↔expanded.
    Option: we can have (floor, ceiling) levels for non-hidden elements, starting at (coalesced, expanded). ctrl+o raises the ceiling, and if it's already at "expanded", it raises the floor. ctrl+shift+o lowers the floor, and if it's already at "coalesced", it lowers the ceiling. If we make it so that user prompts always decline at "coalesced", then even when fully lowered we should get a compact representation of the conversation. Another option: we could have a levelShift, which starts at 0 and adjusts all expansion levels up or down, clamped to [coalesced, expanded]. Neither of these allows for a behavior Anton wants: one-line or coalesce everything that is collapsed-or-lower, leaving expanded things expanded. And another: hide nothing. These behaviors don't have to be fully implemented through these keybindings; `/show preset` is another option.
  - Decided for stage 5 (Anton, 2026-11-24): a toggle edits the policy,
    and every element takes its level from the edited policy; no toggle
    pushes levels into components. Today (after elements-as-data step
    5a) the TUI pushes levels four ways, and each toggle setter in
    src/tui/transcript/transcript.ts knows which kinds it affects:
    - assistant messages and tools: `setLevelOf(levelOf)` from
      `applyLevelOf`, a closure over `transcriptLevel(kind, policy,
      toggles)` (transcript-levels.ts);
    - attachments: `setExpansionLevel(level)` from
      `applyAttachmentLevels`, via the private `attachmentLevel`;
    - user turns: `setExpansionLevels(userTurnExpansionLevels(...))`,
      only in `setToolsExpanded`;
    - compact summaries: `setExpansionLevel(...)`, only in
      `setCompactSummaryExpanded`.

    `setShowThinking` skips user turns and compact summaries, which is
    right only because their levels ignore that toggle: a fact the setter
    holds, not the data. Stage 5 replaces all four with one level source
    every component reads (components' caches already key on the
    `levelOf` closure's identity, so a new closure per policy edit
    invalidates them). Stage 5 also deletes what exists only to push
    levels: Transcript's `assistantComponents` and `compactSummaries`
    lists (and the stream's removal from the former at `message_stop`),
    `applyLevelOf`, `applyAttachmentLevels`, `attachmentLevel`, and the
    components' level setters.
  - Decided for stage 5 (Anton, 2026-11-24): leave room for a
    per-element override on top of the policy, for clicking one element
    to expand it (docs/follow-ups/click-to-expand.md, which also records
    how pi resets per-item state on a global toggle). Open: whether the
    override lives with the element or the component, and whether a
    toggle clears overrides.
- Open for stage 4: tree fold lines in interactive `/tree`, where rows
  are selection targets (cursor, leaf highlight, picking a relinked
  occurrence).
- Decided for stage 4 (Anton, 2026-10-20): every run line, fold lines
  included, uses the views' phrases; not a policy choice.

# WORK LOG

- [x] Derisk with Anton (2026-10-12): levels, policy lookup, `--show`,
      `--full-tree`, ToolView interface, AskUserQuestion collapsed/expanded,
      folded tree lines, presets and `/settings`, staging.
- [x] Reviewer pass (pictl 0b6233c1). Applied: consumer scope; override
      precedence with examples; stage 2 makes run membership follow the
      policy and stage 3 settles fold content before any fold line
      (tree fold lines moved there); criterion 3 says "selected tree";
      criterion 5 enumerates the TUI difference; criterion 6 (pins);
      stage 1 keeps generic call args and plain-text errors; Write's
      preview in `body`.
- [x] 2026-10-12: Anton's review comments addressed (AttachmentView mirrors
      ToolView; `body(level)` with the information convention; Edit diff
      expanded-only; `· …` question separators; `⋮` fold glyph;
      `--full-tree`).
- [x] Stage 1: presentation-policy/stage-1-views.md, implemented (016575f).
- [x] Stage 1.5: presentation-policy/stage-1.5-level-aware-views.md,
      implemented (level-aware `ToolView.render`).
- [x] Stage 2 (level-aware entry views):
      presentation-policy/stage-2-level-aware-entry-views.md,
      implemented and reviewed. The edit.ts/write.ts TODOs belong to stage 3.
- [x] Stage 3 (policy, `--show`, presets, tree rows from shown elements):
      presentation-policy/stage-3-policy.md, implemented and reviewed
      (Anton's R1); its I9 carry-over finished in stage 3.5.
- [x] Stage 3.5 (element and entry views, `render` everywhere):
      presentation-policy/stage-3.5-element-views.md, implemented and
      reviewed.
- [ ] Stage 4 (folds): presentation-policy/stage-4-folds.md (2026-10-20:
      phases 4a/4b; toggles moved to stage 5, settings to 6).
      - [x] 4a (format runs), implemented and reviewed.
      - [ ] Elements as data (presentation-policy/elements-as-data.md),
      which precedes 4b: steps 1–5 done and reviewed (2026-11-26);
      step 6 (formatted messages on elements) next, then the spec's
      critical review.
      - [ ] 4b (tree fold rows): spec after elements as data.
- Plan (Anton, 2026-11-24): 5b (task ad62d95a), then a release with an
  SDK bump (c7cb3661), then elements-as-data step 6 (formatted messages
  on elements, cfa683f4; Anton, 2026-11-25: the release first), 4b
  (44cd6613), stage 5 (906c1b15) and stage 6 (9e6d7238). After this spec: self-updating, and `/tree` navigation
  (expanding single messages, rotating between views of the tree,
  rewinding while taking a set of messages along). The task edges hold
  only real requirements; this order lives here.
