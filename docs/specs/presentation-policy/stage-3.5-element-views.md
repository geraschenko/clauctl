# Stage 3.5: element views and entry views — one `render` shape, one directory each

> Status: **spec** (2026-10-18). Overview: docs/specs/presentation-policy.md.
> Predecessor: presentation-policy/stage-3-policy.md (its I9 carries over
> here). Successor: presentation-policy/stage-4-folds.md.
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

# SPEC

## Problem

The views under `src/view/entry-view/` render at the same `ShownLevel`s
to the same `ViewRendering`, but only `ToolView` has the interface the
spec series promised (`render(…, level, context): ViewRendering`):

- `AttachmentView` has only `header(payload, maxChars)`; a free function
  `attachmentRendering` builds the rendering around it.
- Text and user-turn parts render through free functions
  (`textRendering`, `userTurnRendering`), not views.
- `EntryView` has `header` instead of `render`, and its per-kind bodies
  live in one switch (`entryBody`) beside it in a 540-line file.
- `UserTurnView` and `PromptView` (`sdk-render.ts`) are parsed data, not
  renderers, yet carry the `View` suffix.

The directory layout hides the one real boundary. Two consumers render
different units:

- The tree (`format tree`, `/tree`) and `format entries` render **session
  entries**, through entry views.
- The TUI transcript and `format messages` render **elements** of SDK
  messages and transcript frames; they have no `SessionEntry`, and their
  unit differs from an entry (a TUI tool component spans the call's entry
  and the result's entry).

Both share the element views. Today the element views live inside
`entry-view/`, so the TUI and `format messages` import from
`entry-view/`, and nothing shows or enforces that they never use an
entry view.

## Definitions

- **Element view**: renders one element (a tool call with its result, an
  attachment, a text block, a user-turn part) at one `ShownLevel`. Every
  sink uses element views.
- **Entry view**: renders one session entry's shown elements, each at its
  own level (`levelOf`), by composing element views. Only the tree and
  `format entries` use entry views.
- **`View` suffix** (repo-wide): any type named `…View` has a method
  named exactly `render` returning its rendering. Views of the transcript
  (element and entry views) return `ViewRendering`, whose levels and
  coalesced clause exist for the transcript; views of anything else (the
  permission dialog) return their own `…Rendering` type. An element
  view's `render` takes `(input…, level: ShownLevel, context)`; an entry
  view's takes `levelOf` instead of `level`, because an entry's elements
  have their own levels. Parsed data is a **part**, never a view; a
  structure's own state is named for the structure (`FullTree`), not a
  view of it.

## Decisions

### Layout

```
src/view/
  AGENTS.md              element vs entry views, who may use entry views
  element-view/          ElementView implementations and what they render to
    index.ts             barrel
    view-rendering.ts    ViewRendering, ViewBlock, CoalescedClause, TextRendering, TextViewContext
    expansion-level.ts
    element-kind.ts      + userTurnPartElementKind
    tool-view/           (moved from entry-view/tool-view/; + UNKNOWN_TOOL_CALL)
    attachment-view/     (moved; AttachmentView gets render)
    text-view.ts         TextView, markdownTextView, thinkingView, plainTextView
    thinking-phrase.ts   displayThinkingSeconds, thinkingPhrase, thinkingSummary
    user-turn-part-view.ts  UserTurnPartView, userTurnPartView
    part-text.ts         outputText, commandLine
  entry-view/            EntryView only
    index.ts             barrel: entryRendering, shownEntry, ShownEntry
    entry-view.ts        EntryView
    shown-entry.ts       ShownEntry, shownEntry, entryRendering (+ shown-entry.test.ts)
    entry-view-for.ts    the registry: the only module that imports the per-kind views
    compact-boundary-view.ts  compact-summary-view.ts  user-turn-view.ts
    assistant-view.ts    tool-results-view.ts  attachment-view.ts  other-view.ts
    element-bodies.ts    EntryElement, elementsBody, joinedHeader
    tool-element.ts      toolKind, entryCwd
    message-content.ts   recordBlocks, messageTextLength
  entry-content.ts       SessionEntry → EntryContent (moved; entry views and TUI transcript)
  payload.ts             (moved; attachment views and entry sizes)
```

Size helpers used by one kind live in that kind's file
(`assistantSize`, `toolResultSize`). The per-kind files keep the `-view`
suffix inside `entry-view/`: there, `-view` means "produces an
`EntryView`".

### Renames

`sdk-render.ts`: `UserTurnView` → `UserTurnPart`; `PromptView` (in
`tui/components/user-message.ts`) → `PromptPart`; `CommandView` (in
`tui/components/user-command.ts`) → `CommandPart`; `userTurnViews` →
`userTurnParts`; `userTurnViewsFromText` → `userTurnPartsFromText`.
Fields and parameters holding them follow their type (`views` → `parts`
on the `userTurn` `EntryContent`, `UserFrame`, and the TUI user-turn
component and transcript methods; `commandView` → `commandPart`).

`core/tree/build-tree.ts`: `FullTreeView` → `FullTree` (it is the full
tree's state, like `ContextTree` and `DisplayTree`);
`finishedTreeView` → `finishedFullTree`.

### `PermissionView`

`PermissionView` (`tui/permission-views.ts`) renders a permission
dialog's content. The dialog is not in the transcript (it has no levels
and never coalesces), so it returns its own `PermissionRendering`, not a
`ViewRendering`. `render` replaces `title`, `question` and `body`;
`permissionDialog` calls it once and keeps `request.title ??
rendering.question`. `PermissionBodyLine` and the
`components/permission-prompt.ts` component are unchanged. A dialog body
taller than the screen is a separate bug:
docs/follow-ups/permission-dialog-overflow.md.

### Agent instruction files

The `View` suffix rule goes in the root `AGENTS.md` (a short rule
pointing at `src/view/AGENTS.md`). Claude Code loads nested `CLAUDE.md`
files, not `AGENTS.md`, so a nested `AGENTS.md` needs a `CLAUDE.md`
beside it. Anton's draft `~/Downloads/normalize-agent-files.sh` addresses
this for every agent; during implementation, review it, and if it holds
up, copy it to `scripts/` and run it from `npm run ready`. (If it does
not hold up, stop and discuss before choosing another mechanism.)

### Dependency boundary

A standalone dependency-cruiser rule `entry-view-importers`: only
`src/view/tree-lines.ts`, `src/format/entries.ts` and modules inside
`src/view/entry-view/` may import from `src/view/entry-view/`. Not a
`DEPENDENCY_DAG` edge change: `tui: ["view"]` grants all of `view`, and
the DAG cannot except a subtree without listing every `view` file per
importer. (`/tree` reaches entry views through `tree-lines.ts`; the
transcript, its components and `format messages` cannot import them.)

### `maxChars` and the header line

`EntryView.render` takes one `maxChars`, the width of the body's text
column. Body lines (except expanded and conversation lines) are cut to
it exactly; the header is cut to it too, but a sink that puts its own
columns around the header (the tree's uuid prefix and size column) cuts
that line again, so the header can lose chars the user would want. A
known wart, accepted over passing a second width. `EntryView.render`'s
doc comment says so.

### Stage 3 carry-over (its I9)

- Living docs drop the removed flags and symbols (`--filter`,
  `--tool-results`, `FILTER_MODES`, `passesFilter`, `entryRow`,
  `isHumanPrompt`): format-tree.md, tree-presentation.md,
  entry-views.md, the overview spec (including its definition of
  coalesced as "one-line in runs"). Finished specs are history and stay.
- The transcript test named "READ_ONLY_TOOLS without a bespoke view…" is
  renamed to what it tests now.
- A tree test for stage 3 criterion 6: prompt and assistant-text bodies
  under `--show conversation`.
- Stage 3's critical review (review.md) and the overview WORK LOG.

## Success criteria

1. **Layout.** The tree under `src/view/` matches Layout. `entry-view/`
   holds only `EntryView`, its per-kind implementations, its registry and
   their helpers.
2. **View suffix.** `ToolView`, `AttachmentView`, `TextView`,
   `UserTurnPartView` and `EntryView` each have a `render` returning a
   `ViewRendering`; `PermissionView` has a `render` returning a
   `PermissionRendering`. `AttachmentView.header`, `EntryView.header`,
   `PermissionView.title`/`question`/`body`, `attachmentRendering`,
   `textRendering`, `userTurnRendering` and `entryBody` no longer exist.
   No other type in `src/` is named `…View` (grep `View\b` in type,
   interface and class declarations).
3. **Renames.** No `UserTurnView`, `PromptView`, `CommandView`,
   `FullTreeView`, `finishedTreeView`, `userTurnViews`, or
   `userTurnViewsFromText` remains in `src/`, `tests/`, `scripts/` or
   living docs.
4. **Boundary.** `entry-view-importers` is in `.dependency-cruiser.cjs`;
   `npm run ready` passes; adding an import of `view/entry-view/` to
   `src/tui/transcript/transcript.ts` makes `npm run ready` fail (checked
   by hand once, not committed).
5. **Output unchanged.** Every existing test of `format tree`,
   `format entries`, `format messages`, `/tree`, the transcript and the
   permission dialog passes
   with only import paths and renamed symbols changed (the stage-3
   carry-over test rename and new test aside).
6. **Docs.** The root `AGENTS.md` states the `View` suffix rule;
   `src/view/AGENTS.md` states the element/entry view Definitions and
   the boundary rule (naming `entry-view-importers` as its keeper); a
   Claude Code session started in the repo loads `src/view/AGENTS.md`
   when working under `src/view/` (Agent instruction files). No living doc, script or test
   comment names an old path (`entry-view/tool-view`,
   `entry-view/attachment-view`, `entry-view/text-view.ts`,
   `entry-view/user-turn-view.ts`, `entry-view/entry-content.ts`,
   `entry-view/payload.ts`, `src/view/entry-view/view-rendering.ts`).
   `scripts/claude-tools/generate.ts` writes the new `generated.ts` path.
7. **Stage 3 carry-over** done as listed; stage 3's WORK LOG marks I9
   moved here.

## Type design

Unchanged: `ToolView`, `ViewRendering`, `ViewBlock`, `CoalescedClause`,
`TextRendering`, `TextViewContext`, `ShownLevel`, `ExpansionLevel`,
`ElementKind`, `ShownEntry`, `DagRow`.

### Element views

```ts
// element-view/text-view.ts
/** one-line: oneLinePrefix(text, maxChars); collapsed: the first
 *  COLLAPSED_TEXT_LINES lines; expanded: all. Coalesced: thinking gives its
 *  clause; markdown and plain decline with their one-line rendering. */
export interface TextView {
  render(text: string, level: ShownLevel, context: TextViewContext): TextRendering;
}
export const markdownTextView: TextView;  // body block kind "markdown"
export const thinkingView: TextView;      // "thinking"
export const plainTextView: TextView;     // "plain"
export const COLLAPSED_TEXT_LINES = 5;

// element-view/thinking-phrase.ts
export function displayThinkingSeconds(seconds: number): number;
export function thinkingPhrase(seconds: number | undefined, style: Style): string;
export function thinkingSummary(header: string | undefined): string;

// element-view/user-turn-part-view.ts
/** prompt, contextTag: plainTextView. slashCommand, bashInput: header
 *  only. commandOutput, bashOutput: a "result" block. */
export interface UserTurnPartView {
  render(part: UserTurnPart, level: ShownLevel, context: TextViewContext): TextRendering;
}
export const userTurnPartView: UserTurnPartView;

// element-view/part-text.ts
export function outputText(part: UserTurnPart): string | undefined;
export function commandLine(part: UserTurnPart): string | undefined;

// element-view/element-kind.ts (moved from user-turn-view.ts, renamed)
export function userTurnPartElementKind(part: UserTurnPart, textKind: UserTextKind): ElementKind;

// element-view/attachment-view/attachment-view.ts
export interface AttachmentViewContext extends TextViewContext {
  /** The attachment's type: the header's `<type>: ` prefix. */
  readonly type: string;
}
/** Header: `<type>: <summary>` (`<type>` when the summary is empty).
 *  Body from the wire texts (wireTextRendering). */
export interface AttachmentView<P> {
  render(
    payload: P,
    wireTexts: readonly string[] | undefined,
    level: ShownLevel,
    context: AttachmentViewContext,
  ): ViewRendering<string>;
}
export const defaultAttachmentView: AttachmentView<unknown>;

// element-view/attachment-view/wire-text-rendering.ts
/** What attachmentRendering returns today, given the view's summary:
 *  collapsed, one ⤷ line (collapsedOutputSummary); expanded, the wire
 *  texts as a "result" block; empty when wireTexts is undefined; declines
 *  coalesced with the one-line rendering. Every attachment view's render
 *  returns it. */
export function wireTextRendering(
  type: string,
  summary: string,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
): ViewRendering<string>;

// element-view/tool-view/tool-view-for.ts (moved from entry-view.ts)
export const UNKNOWN_TOOL_CALL: ToolCall;
```

`attachmentViewFor(type)` and `toolViewFor(name)` keep their
signatures.

### Entry views

```ts
// entry-view/entry-view.ts
export interface EntryView<C extends EntryContent> {
  glyph(content: C): string;
  size(entry: SessionEntry, content: C): number;
  /** C restricted to its shown elements (levelOf not hidden); undefined
   *  when none shows and nothing else (an abnormal stop) shows the entry. */
  shown(
    content: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    levelOf: (kind: ElementKind) => ExpansionLevel,
  ): C | undefined;
  /** `shown`'s elements at their levels. Body lines are cut to maxChars
   *  except expanded and conversation lines; the header too, and a sink
   *  that prefixes it cuts it again. */
  render(
    entry: SessionEntry,
    shown: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    levelOf: (kind: ElementKind) => ExpansionLevel,
    maxChars: number,
  ): ViewRendering<string>;
}

// entry-view/shown-entry.ts (not entry-view.ts: the per-kind files import
// EntryView, and no-circular counts type-only imports)
export interface ShownEntry { /* unchanged */ }
export function shownEntry(entry, toolCalls, levelOf): ShownEntry | undefined;
  // entryContent → entryViewFor(content).shown, .glyph, .size
export function entryRendering(shown: ShownEntry, toolCalls, levelOf, maxChars): ViewRendering<string>;
  // entryViewFor(shown.shown).render(...)

// entry-view/entry-view-for.ts
export const entryViews: { readonly [K in EntryContent["kind"]]: EntryView<Extract<EntryContent, { kind: K }>> };
export function entryViewFor(content: EntryContent): EntryView<EntryContent>;

// one file each; `<kind>EntryView` names avoid colliding with element views
export const compactBoundaryEntryView: EntryView<Extract<EntryContent, { kind: "compactBoundary" }>>;
// compactSummaryEntryView, userTurnEntryView, assistantEntryView,
// toolResultsEntryView, attachmentEntryView, otherEntryView likewise

// entry-view/element-bodies.ts
/** One element of an entry: its kind (for levelOf) and its element
 *  view's rendering at a level. */
export interface EntryElement {
  readonly kind: ElementKind;
  readonly render: (level: ShownLevel) => ViewRendering<unknown>;
}
/** Each element at levelOf(kind) (coalesced as one-line; hidden skipped),
 *  non-expanded non-conversation lines cut to maxChars, bodies joined. */
export function elementsBody(
  elements: readonly EntryElement[],
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxChars: number,
): Pick<ViewRendering<string>, "body" | "nextLevelShowsMore">;
/** parts joined by spaces, cut to maxChars. */
export function joinedHeader(parts: readonly string[], maxChars: number): string;

// entry-view/tool-element.ts
export function toolKind(toolCalls: ReadonlyMap<string, ToolCall>, toolCallId: string): ElementKind;
export function entryCwd(entry: SessionEntry): string | undefined;

// entry-view/message-content.ts
export function recordBlocks(entry: SessionEntry): Record<string, unknown>[];
export function messageTextLength(entry: SessionEntry): number;
```

### Permission views

```ts
// tui/permission-views.ts
export interface PermissionRendering {
  readonly title: string;
  readonly question: string;
  readonly body: readonly PermissionBodyLine[];
}
export interface PermissionView<A> {
  render(args: A, context: ToolViewContext): PermissionRendering;
}
```

### Full tree

```ts
// core/tree/build-tree.ts (renamed; shape unchanged)
export interface FullTree { parentMap; nodes; awaitingAnchors }
export function finishedFullTree(parentMap: ParentMap): FullTree;
```

### Placement

`attachmentKind` (hook context → its call's tool kind) lives in
`entry-view/attachment-view.ts`, its one user.

## Data flow

Unchanged from stage 3. Tree: `shownEntry` (visibility, glyph, size) →
renderdag layout → `entryRendering` at the row's text width. Each entry
view's `render` builds its `EntryElement`s from element views and hands
them to `elementsBody`; its header comes from the elements' one-line
renderings through `joinedHeader`. The TUI and `format messages` call
element views directly, as today, under their new names.

## Cost

No runtime cost. The cost is churn: about 25 importers change paths,
plus tests, scripts and living docs. Review focus: that the first step
is moves and renames only, and that each `render` returns what the
function it replaces returned (criterion 5).

## Edge cases

- An attachment view whose summary is empty gives header `<type>`
  (today's `attachmentRendering`), now in `wireTextRendering`.
- The TUI attachment component calls
  `attachmentViewFor(type).render(payload, wireTexts, level, {maxChars,
  type})` at its non-hidden levels.

## Non-goals

- Folds and `format messages`' own runs (stage 4); the TDCs in
  `format/messages.ts` and `format/message-level.ts` stay.
- A generic `ElementView` interface type: element views take different
  inputs and no code works over "any element view"; the convention is
  documented in `src/view/AGENTS.md`.
- A second width for the header line.

# IMPLEMENTATION IDEAS

- Steps, each ending with `npm run ready` green:
  1. Moves and renames only (Layout's moved files, Renames; barrels;
     generator path; import paths).
  2. Element views get `render`: `TextView`, `UserTurnPartView`,
     `AttachmentView` (+ `wireTextRendering`); callers switch.
  3. Entry views split: per-kind files, `entry-view-for.ts`, helpers,
     `shown` and `render` methods.
  4. `PermissionView.render`.
  5. `entry-view-importers` rule; root and `src/view/` AGENTS.md;
     review and adopt normalize-agent-files.sh.
  6. Stage 3 carry-over, then the critical review of 3.5.
- Move files with plain `mv` (git is the user's); git detects the
  renames when the user stages.
- entry-view.test.ts tests through `shownEntry`/`entryRendering`, so it
  becomes shown-entry.test.ts; text-view.test.ts and user-turn-view.test.ts
  move beside their modules.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] Derisk with Anton (2026-10-18): layout, element/entry view split,
      `View` suffix rule, Part renames, standalone boundary rule,
      single `maxChars` (header wart documented), stage 3's I9 carried
      over. Type design and data flow approved.
- [x] Critique (2026-10-18), resolved with Anton: the `View` rule is
      repo-wide; `CommandView` → `CommandPart`, `views` → `parts`;
      `FullTreeView` → `FullTree`; `PermissionView.render` returns its
      own `PermissionRendering` (a dialog is not in the transcript, so
      `ViewRendering`'s levels and clause would be dead fields); dialog
      overflow is a follow-up; nested AGENTS.md loading through
      normalize-agent-files.sh, explored during implementation.
- [x] Anton: stop for review after step 1 (moves and renames); steps 2–6
      run through and are reviewed together.
- [x] Step 1 (2026-10-18): moves and renames. Files moved per Layout
      (`text-view.ts` → `element-view/text-view/text-view.ts`,
      `user-turn-view.ts` → `element-view/user-turn-part-view/
      user-turn-part-view.ts`, tests beside them); `element-view/index.ts`
      barrel; `entry-view/index.ts` exports only entry-view symbols;
      `UNKNOWN_TOOL_CALL` → `tool-view-for.ts`; `userTurnPartElementKind`
      → `element-kind.ts`; Renames applied in `src/` (part-holding fields,
      parameters and locals → `part(s)`, `isOutputView` → `isOutputPart`,
      `UserMessageComponent.view` → `promptPart`); generator and capture
      script paths. Not yet: splitting `text-view.ts` (thinking-phrase)
      and `user-turn-part-view.ts` (part-text) — step 2, with `render`;
      living docs naming the old symbols — step 6's docs pass.
      `npm run ready` green (1049 tests). Anton committed (796d177).
- [x] R1 (796d177 TDC on user-turn-part-view.ts): the `-view` suffix
      stands (step 2 makes it `UserTurnPartView`); the `text-view/` and
      `user-turn-part-view/` subdirectories had no responsibility beyond
      holding one view and one helper, so both views, their tests and
      their helpers sit directly in `element-view/` (Layout updated).
      Subdirectories in `element-view/` are for view families with a
      registry (`tool-view/`, `attachment-view/`).
- [x] Step 2: element views get `render` (TextView, UserTurnPartView,
      AttachmentView + wireTextRendering); split thinking-phrase.ts and
      part-text.ts. Each attachment view's former `header` is a private
      `summary` in its file; hook-additional-context falls back to
      `defaultAttachmentView.render`. The attachment test's `summaryOf`
      strips the asserted `<type>:` prefix. `ready` green (1049).
- [x] Step 3: entry views split into the per-kind files, the registry
      and the helpers; each view has `shown` and `render`, the header
      through `joinedHeader` (which drops empty parts). The user-turn view
      collapses each part header with oneLinePrefix first: a command
      part's header is its raw, possibly multi-line, command (caught by
      the 3.5 review; pinned in shown-entry.test.ts). Deviation, for
      Anton's review: `ShownEntry`/`shownEntry`/`entryRendering` live in
      `shown-entry.ts`, because `entry-view.ts` importing the registry
      makes a type-only cycle that `no-circular` rejects (Layout and Type
      design updated). `ready` green (1049).
- [x] Step 4: PermissionView.render → PermissionRendering;
      `PermissionDialog.body` became `readonly PermissionBodyLine[]` to
      take the rendering's readonly body. `ready` green (1049).
- [x] Step 5: `entry-view-importers` rule (criterion 4 checked by hand: an
      import of `view/entry-view/index.ts` added to transcript.ts fails
      depcruise; removed). Root AGENTS.md: View-suffix rule and the
      nested-instructions convention; `src/view/AGENTS.md`.
      normalize-agent-files.sh reviewed and adopted as
      `scripts/normalize-agent-files.sh` with two changes: `--fix` uses
      plain `mv`/`ln` (the draft ran `git mv`/`git add`, which would
      stage from `npm run ready`); `xargs -d '\n'` so paths with spaces
      survive. `ready` runs `--fix` after fmt; `presubmit` runs `--check`.
      Its first run symlinked CLAUDE.md beside src/view, src/tui,
      src/core/tree and docs/follow-ups (the last three were never
      loaded by Claude Code before). Not verified with a live Claude Code
      session that the nested symlinked CLAUDE.md loads.
- [x] Step 6: stage 3 carry-over. Docs: the overview's coalesced/one-line
      definitions (one-line is never in a run) and its AttachmentView
      decision; superseded banners on format-tree.md (whose banner said
      filters and entrySummary still held), tree-presentation.md and
      entry-views.md. Their bodies, and other implemented specs naming
      old symbols, are history and stay. `tree-selector.ts`'s header said
      `--filter conversation`. `textRendering` inlined into `textView`
      (criterion 2). Transcript test renamed to "a coalesced tool without
      its own clause folds as \"Used <Name> N times\""; criterion-6 tree
      test in src/format/tree.test.ts. Overview WORK LOG and stage-3 I9
      updated. `src/core/generated/` untouched.
- [x] Critical reviews of stage 3 and 3.5 (fresh-context sub-agents).
      Stage 3: findings R2a–d recorded in the stage-3 WORK LOG for
      Anton's decision. Stage 3.5, fixed: a multi-line bash/slash
      command put a newline into the row header (now `oneLinePrefix` per
      part; test in shown-entry.test.ts); the `EntryView.render` doc
      claimed every line is cut; stale paths in the overview;
      src/view/AGENTS.md said the registry is the only importer of the
      views (it is the only importer from outside the family). Open, for
      Anton: `parts` vs `part: ItemPart` name collision in
      tui/transcript.ts (rename to `itemPart`?); each attachment view
      repeats `render: … => wireTextRendering(context.type, summary(…),
      …)` (a `summaryAttachmentView` helper would remove it); entry
      views walk the shown elements twice (header, body); the
      `element-bodies.ts` name doesn't cover `joinedHeader`; `entryViews`
      and `EntryElement` are exported with no outside user; "block view"
      wording lingers in comments and one messages.test.ts name.
