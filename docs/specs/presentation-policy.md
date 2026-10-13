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
type Presentation = "hidden" | "folded" | "collapsed" | "expanded";
```

- hidden: not shown.
- folded: one clause in a fold line, together with consecutive folded
  elements.
- collapsed: header plus the collapsed body.
- expanded: header plus the expanded body.

A **presentation policy** maps each element kind to a level. Sources
apply in order: built-in default, settings file, then each `--show` flag
as its own source. A later source's match wins over an earlier one's,
whatever their specificity; within one source the most specific rule
wins: exact (`tool:Read`, `attachment:file`), then family (`tool:*`,
`attachment:*`), then `*`. So `--show '*=collapsed'` overrides the
default `tool:Read=folded`, and `--show '*=hidden' --show tool:Bash=collapsed`
shows only Bash.

Kinds:

- one per entry classification in `entryViewFor`
  (src/format/entry-view/entry-view-for.ts): prompt, user text, assistant
  text, thinking, compact boundary, compact summary, other (bookkeeping);
  exact names are settled in stage 2;
- `tool:<Name>` for every tool in `toolViews`
  (tool-view/tool-view-for.ts) and every read-only tool (folded by
  default, so the default policy takes over from `READ_ONLY_TOOLS`), plus
  `tool:*`. A call and its result are one `tool:<Name>` element;
- `attachment:<type>` for every type in the attachment-view registry
  (attachment-view/attachment-view-for.ts), plus `attachment:*`. An
  attachment the CLI renders to nothing gets its level from its kind like
  any other.

The entry's kind comes from the classification `entryViewFor` already
makes; it is not computed a second time.

The built-in default is detailed: read-only tools folded, most tools
collapsed, a few expanded (Edit, Write). Named presets exist; `--show` selects
one. The conversation preset (stage 2) shows `tool:AskUserQuestion`, both the
call and its result, alongside prompts and assistant text: it is a turn of
the conversation (see AskUserQuestion below).

### Flags

- `--show <kind>=<level>`, repeatable, applied in order:
  `--show 'attachment:*=hidden' --show tool:Edit=folded`. `--show
  '*=collapsed'` shows everything (the common `format tree` case). A
  preset is selectable through `--show` (syntax: stage 2).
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
  /** Short result-derived outcome ("+10 -2", "3L, 45B"); absent while
   *  pending. */
  readonly outcome?: string;
}

interface ToolBlock {
  readonly text: string;
  /** "result": the ⤷ summary block (error-styled for an error result);
   *  "plain": unstyled (Edit's diff). */
  readonly kind: "result" | "plain";
}

interface ToolView<A> {
  /** Every non-hidden level; varies with pending vs resolved, not with
   *  the level. */
  header(args: A, context: ToolViewContext, result?: RenderToolResult): ToolHeader;
  /** The TUI hides the call while its dialog presents it; `format`
   *  ignores this. */
  readonly hiddenWhilePending?: true;
  headerLink?(args: A): string | undefined;
  body(
    args: A,
    level: "collapsed" | "expanded",
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolBlock[];
  /** The count phrase of a fold line ("read 2 files"). */
  foldLabel?(count: number, style: Style): string;
}
```

- `header` never returns undefined. Hiding a pending AskUserQuestion is
  TUI behaviour, published as `hiddenWhilePending`.
- `body` replaces `resultSummary` and `resultBody`. By convention, the
  expanded body carries every piece of information the collapsed body
  does (not necessarily as a text prefix: the collapsed body may hold a
  stand-in such as `Read 42 lines` that the expanded body replaces with
  the content). The generic expanded form (JSON args plus full content)
  moves from `ToolExecutionComponent` into `defaultToolView.body`; views
  that want the generic rule delegate to it.
- Edit's collapsed body is its outcome (`Added 11 lines, removed 1
  line`); the diff is expanded only, and Edit defaults to expanded. Its
  expanded form no longer shows the JSON arguments: the TUI is for
  reading, and the entry or session file has the exact arguments.
  Write follows Edit: its preview is expanded only, and Write defaults
  to expanded (both from stage 2).
- `format` keeps what it shows today: a call without a view still shows
  its identifying arguments, and an error result says so in plain text.
- The one-line header (name, description, arg, outcome) is a call's
  folded clause and its tree line; one shared function renders it.
- `EntryView` changes with it: tool-call and tool-result summaries come
  from the one-line header, which needs call id → {name, input} instead
  of call id → name.

### AttachmentView

`AttachmentView` mirrors `ToolView`: today's one-line `summary` becomes
`header(payload) → string` (the tree and `format entries` line), and
`body(payload, level, …)` gives the collapsed and expanded forms with
the same convention as `ToolView.body`. Stage 1 does only the rename; `body`
arrives with its first consumer, after a pass over every attachment
type deciding each one's collapsed and expanded body (e.g. `file`'s
expanded body is the full file).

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
- Coalesced runs stay: thinking, read-only and Bash activity keep their
  compact run lines until stage 3 drives folds from the policy.

### Tree

- Every element kind can be shown, folded or hidden through `--show`.
- Folded entries render as one **fold line** (stage 3): the glyph `⋮`
  (several entries collapsed vertically into one line), the fold text,
  and the run's first uuid. A run spans only a straight chain; a fork or
  merge point ends it.

### TUI and settings

- Folds become a level: "expand folds" (folded → collapsed) is a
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
   AskUserQuestion as a turn; the `AttachmentView` change. Until stage 2,
   `--tool-results summary` and `full` map to collapsed and expanded, and
   `none` is removed.
2. **Policy.** `Presentation`, the policy and its lookup, the kinds, the
   default and presets, `--show`, `--full-tree`. Run membership in `format
   messages` becomes "the element's level is folded" (run lines keep
   their text); an explicit non-folded level takes an element out of
   runs.
3. **Folds.** The fold-line content (count phrase vs listed one-line
   headers), then folds driven by it in the TUI, `format messages` and
   the tree (fold lines); "expand folds".
4. **Settings.** The settings file's policy and `/settings`.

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
- Open for stage 2: the exact kind names; preset names and syntax; how a
  policy applies to a tree entry in practice (one CLI content block per
  assistant entry makes most entries one element).
- Open for stage 2: who owns the level of content rendered inside a tool
  (hook context, an `attachment:hook_additional_context`; a subagent's
  nested transcript).
- Open for stage 3: tree fold lines in interactive `/tree`, where rows
  are selection targets (cursor, leaf highlight, picking a relinked
  occurrence).
- Open for stage 3: whether a fold line uses the view's count phrase
  (TUI, claude parity) or the listed one-line headers (`format`), and
  whether that is itself a policy choice.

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
- [ ] Stage 1 spec: drafted at presentation-policy/stage-1-views.md;
      open questions A–H with Anton.
