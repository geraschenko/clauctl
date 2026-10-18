# Stage 3: the presentation policy — kinds, presets, `--show`, `--full-tree`

> Status: **spec** (2026-10-16). Overview: docs/specs/presentation-policy.md
> (Decisions: Levels and the policy, Flags, Consumers, Tree; Implementation
> order item 3). Predecessor:
> presentation-policy/stage-2-level-aware-entry-views.md.
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

# SPEC

## Problem

Stage 2 made every element render at any `ExpansionLevel` and gave every
element an `ElementKind`, but nothing maps kinds to levels yet. Two
stand-ins and three separate mechanisms decide instead:

- `transcriptLevel(kind, toggles)` (src/tui/transcript/transcript-levels.ts)
  for the TUI, and `messageLevel(kind, options)`
  (src/format/message-level.ts) for `format`, which reads one flag,
  `--tool-results`, for every tool.
- `format tree` and `/tree` choose rows through `--filter`
  (`passesFilter`, src/view/tree-lines.ts), which mixes element visibility
  with the tree choice (`raw`).
- `READ_ONLY_TOOLS` and `isCoalescableAssistant` (src/format/messages.ts)
  decide run membership in `format messages` on their own.
- `format tree` shows every row as one line; there is no way to see an
  entry's collapsed or expanded form in the tree.
- Edit's collapsed form carries the full diff and Write's the full
  preview (TODOs in tool-view/edit.ts and write.ts).

## Definitions

- **Kind string**: the textual form of an `ElementKind` or a pattern, as
  `--show` takes it: `prompt`, `command`, `assistant-text`, `thinking`,
  `compact-summary`, `compact-boundary`, `other`, `injected`,
  `tool:<Name>`, `tool:*`,
  `attachment:<type>`, `attachment:*`, `*`.
- **Source**: an ordered list of rules (`<pattern>=<level>`). The
  built-in default, a preset, and each `--show` argument are one source
  each.
- **Policy**: sources in application order, the first being the default.
- **Preset**: a named source. `--show <name>` applies it like any other
  source; presets have no further semantics.
- **Message sink**: a command whose output goes through `MessageFormatter`
  or `EventFormatter`: `format messages`, `format events`, `prompt`,
  `tail`.

## Decisions

### Kinds

- `ElementKind` gains `{ kind: "compactBoundary" }`, `{ kind: "other" }`
  and `{ kind: "injected" }`. `compactBoundary` is the compact boundary
  entry; `other` is `EntryContent`'s `other` (system entries other than
  the boundary, unclassified entries); `injected` is the text (prompt and
  contextTag views) of a user turn that is not a human prompt
  (`isPromptEntry` false: `isMeta` text, task notifications, other
  CLI-injected user text). All three are hideable like any kind.
- Kind strings are kebab-case (Definitions). `assistantText` is
  `assistant-text`.
- An unknown kind string is a usage error, except that `tool:<Name>` and
  `attachment:<type>` accept any name (MCP tools and new attachment types
  are not known in advance).
- Abnormal-stop notices and interrupt markers are not elements. An
  abnormal stop shows its entry's row in the tree even when every element
  is hidden (today's `conversation` filter); an interrupt marker shows
  only with its row.

### Lookup

`policyLevel(presentationPolicy, kind)` walks the sources from last to first; the
first source with a rule matching `kind` decides. Within a source the most
specific match wins: exact, then family (`tool:*`, `attachment:*`), then
`*`; among equally specific matches in one source, the last wins. The
default source contains `*`, so every lookup ends with a level.

### Presets

The **default** source holds the TUI's levels today:

```
*=collapsed
prompt=expanded
injected=expanded
assistant-text=expanded
thinking=coalesced
attachment:*=hidden
tool:Edit=expanded
tool:Write=expanded
tool:<Name>=coalesced     for every Name in READ_ONLY_TOOLS
```

- **conversation**: `*=hidden`, `prompt=expanded`,
  `assistant-text=expanded`, `compact-summary=collapsed`,
  `compact-boundary=collapsed`, `tool:AskUserQuestion=collapsed`.
- **all**: `*=collapsed`.
- `default` is also selectable by name (`--show default` resets
  everything earlier on the command line, since its source contains `*`).

### One default policy

Every sink starts from the default source, with these exceptions:

- `format tree` starts from `atMostOneLineSource(DEFAULT_SOURCE)`: the
  default source with every collapsed or expanded level replaced by
  one-line. The rounding applies to whatever source is the default, so
  once stage 5's settings file supplies the user's default, the tree
  rounds that instead. A bare `format tree` is one-line; `--show` rules
  apply as given, so `--show all` gives every row its collapsed body and
  `--show conversation` prints prompts and assistant text in full.
- `/tree` is one-line only: its rows take `atMostOneLine(policyLevel([
  DEFAULT_SOURCE, conversation], kind))` (fixed in stage 3; cycling
  presets and expanding rows in `/tree` is follow-up work).
- `format entries` ignores the presentation policy: it is a dump of every record.
- The TUI transcript takes no `--show` in stage 3 (settings: stage 5).

### `--show` and `--full-tree`

- `--show <arg>`, repeatable, applied in order after the default: a bare
  word is a preset name, `<kind>=<level>` is one rule. Taken by every
  message sink and `format tree`.
- `format tree` loses `--filter`; `--full-tree` selects the full tree
  (today's `--filter raw`). Today's other filters map to `--show`:
  `all` → `--show all`, `conversation` → `--show conversation`,
  `user-only` → `--show '*=hidden' --show prompt=one-line --show
  compact-summary=one-line`.
- `--tool-results` is removed; `--show 'tool:*=expanded'` replaces
  `--tool-results expanded`.

### TUI

The level of a transcript element is `policyLevel(DEFAULT_POLICY, kind)`
adjusted by today's toggles (stage 4 turns them into presentation-policy edits):

- ctrl+o (`toolsExpanded`): a shown `tool:*` or `command` element becomes
  expanded.
- ctrl+t (`showThinking`): thinking becomes expanded, and a coalesced tool
  becomes collapsed.

### `format` sinks

- An element's level is its presentation-policy level, except that a coalesced element
  outside a run renders at one-line, and a hidden element renders nothing.
  (A message holding thinking and shown text is not a run; its coalesced
  thinking prints `[thinking] <prefix>` as today.)
- **Run membership** (per message): an assistant message joins a run when
  it has no error, no non-blank shown text, every shown thinking and tool
  element is coalesced or one-line, and at least one element is. Tool
  results join as today (non-error, call in the run).
- **Run rendering**: thinking contributes the thought clause at either
  level; a coalesced tool contributes a clause (`Read a, b`) for any tool
  name; a one-line tool gets its own call line, `[Name arg → 3L, 45B]`,
  which is today's Bash line text.
- No flag disables runs: an element at collapsed or expanded is outside
  them by its level.

### Tree rows at every level

- A row is shown when any of its entry's elements is shown (or an
  abnormal stop, see Kinds). An absorbed entry keeps its own row and takes
  its absorbing entry's kind: a tool result and hook context take the
  call's `tool:<Name>` (through the tree's call map), a `queued_command`
  attachment takes `prompt`.
- The row's first line is the one-line summary of its shown elements
  (hidden thinking drops out of a text row). Below it come the body lines
  of each shown element at its level, coalesced rounding to one-line until
  stage 4 brings fold lines.
- A tool call row renders the view without a result (the call's body); a
  result row renders with the result and keeps only `"result"` blocks. So
  Edit's call row carries the diff at expanded and its result row the
  outcome.
- Body lines follow renderdag's multi-line message layout
  (`PrefixLinesToText`): they sit beside the row's link and terminator
  lines, then beside its repeated `postAncestry` padding line, all at the
  row's label column:
  ```
  ● a1b2 summary
  ├─╮ body line 1
  │ │ body line 2
  │ ● c3d4 …
  ```
  At expanded they wrap at `--width` (continuations at the same column);
  at collapsed they are cut like the label.
- The current-leaf exemption stays: a hidden current leaf shows at
  one-line.

### Edit and Write

Edit's collapsed body is its outcome (`Added 11 lines, removed 1 line`);
the diff is expanded only. Write's preview is expanded only. Both default
to expanded (default source).

## Success criteria

1. `transcriptLevel`, `messageLevel`'s `--tool-results` reading,
   `--tool-results`, `--filter`, `FILTER_MODES`, `FilterMode` and
   `passesFilter` are gone; every level comes from `policyLevel`.
2. `policyLevel` tests: precedence across sources (`--show '*=collapsed'`
   overrides the default's `tool:Read=coalesced`; `--show '*=hidden'
   --show tool:Bash=collapsed` shows only Bash); specificity within a
   source; presets compose with later rules.
3. `parseShow` tests: every kind string, the three presets, unknown kinds
   and levels rejected, arbitrary `tool:`/`attachment:` names accepted.
4. The TUI's rendering is unchanged except Edit's and Write's collapsed
   forms (reached only through a presentation policy that sets them collapsed).
5. `format messages` output is unchanged except these intended
   differences: Bash renders collapsed (header plus `⤷` block) outside
   runs; Edit and Write render expanded (full diff, full preview); command
   output and the compact summary render collapsed (today expanded);
   hidden elements print nothing. Tests pin each.
6. `format tree` with no flags is one-line and shows every row today's
   `--filter all` shows, except attachment rows (hidden by default).
   `--show conversation` shows today's `--filter conversation` rows plus
   AskUserQuestion's call and result rows, with summaries built from shown
   elements only (an assistant row's hidden thinking and tool headers drop
   out) and prompt and assistant text bodies below their rows.
   `--full-tree --show all` shows every row of today's `--filter raw`.
7. `format tree --show 'tool:*=expanded'` shows tool bodies under their
   rows with intact graph columns, wrapped expanded lines indented to the
   label column (tests on a branching tree).
8. `/tree` shows today's rows plus AskUserQuestion's, all one-line, with
   summaries built from shown elements only.
9. `format entries` output is unchanged.
10. `npm run ready` passes.

## Type design

```ts
// src/view/entry-view/element-kind.ts — two new members
export type ElementKind =
  | …
  | { readonly kind: "compactBoundary" }
  | { readonly kind: "other" }
  | { readonly kind: "injected" };

// src/view/entry-view/user-turn-view.ts — the turn's origin decides
// between prompt and injected for user text views
export function userTurnElementKind(
  view: UserTurnView,
  isPrompt: boolean,
): ElementKind;

// src/core/session/file.ts — entryToSessionMessage also copies `origin`
// and `version` (when present), so isHumanPrompt classifies stored
// records like entries.

// src/core/session/entry-predicates.ts — the pre-origin fallback serves
// historical session files only; live frames come from the pinned CLI.
export interface StoredUserMessage { type?; origin?; version?; isMeta?; message? }
export function isHumanPrompt(stored: StoredUserMessage): boolean;
export function isHumanFrame(frame: { origin?: unknown }): boolean; // origin only

// src/view/presentation-policy/policy.ts
export type KindPattern =
  | { readonly match: "exact"; readonly kind: ElementKind }
  | { readonly match: "family"; readonly family: "tool" | "attachment" }
  | { readonly match: "any" };
export interface PolicyRule {
  readonly pattern: KindPattern;
  readonly level: ExpansionLevel;
}
/** One source: the default, a preset, or one --show. */
export type PolicySource = readonly PolicyRule[];
/** Sources in application order; the first contains `*`. */
export type PresentationPolicy = readonly PolicySource[];
export function policyLevel(
  presentationPolicy: PresentationPolicy,
  kind: ElementKind,
): ExpansionLevel;
/** collapsed and expanded → one-line; other levels unchanged. */
export function atMostOneLine(level: ExpansionLevel): ExpansionLevel;
/** The source's rules with their levels through atMostOneLine. */
export function atMostOneLineSource(policySource: PolicySource): PolicySource;

// src/view/presentation-policy/show-arg.ts
/** `<kind>=<level>` → one rule; a bare word → a preset. UsageError otherwise. */
export function parseShow(arg: string): PolicySource;

// src/view/presentation-policy/presets.ts
export const READ_ONLY_TOOLS: ReadonlySet<string>; // moved from tool-view.ts
export const DEFAULT_SOURCE: PolicySource;
export const PRESETS: ReadonlyMap<string, PolicySource>; // default, conversation, all
export const DEFAULT_POLICY: PresentationPolicy; // [DEFAULT_SOURCE]

// src/commands/show-flag.ts
export const showFlags: { show: /* repeatable, parsed by parseShow */ };
/** [base, ...flags.show]: each --show argument is its own source (one
 *  rule, or a preset's rules), so a later --show wins over an earlier one
 *  whatever their specificity. base is DEFAULT_SOURCE, or
 *  atMostOneLineSource(DEFAULT_SOURCE) for `format tree`. */
export function policyFromFlags(
  base: PolicySource,
  flags: { show?: readonly PolicySource[] },
): PresentationPolicy;

// src/format/types.ts
export interface MessageFormatOptions {
  presentationPolicy: PresentationPolicy; // replaces toolResults
  maxToolArgChars: number;
}

// src/format/message-level.ts
/** The policy's level; coalesced → one-line (outside a run); hidden → undefined. */
export function messageLevel(
  kind: ElementKind,
  presentationPolicy: PresentationPolicy,
): ShownLevel | undefined;

// src/format/messages.ts (module-private)
function isCoalescableAssistant(
  rendered: RenderAssistant,
  presentationPolicy: PresentationPolicy,
): boolean;
// CoalescedBashLine generalizes to a call line: { kind: "call"; name;
// arg; resultSummary } (Bash: arg is the command).

// src/view/entry-view/entry-view.ts
export interface BodyLine {
  readonly text: string;
  /** Expanded lines wrap; collapsed lines are cut. */
  readonly wrap: boolean;
}
export interface EntryRow {
  readonly glyph: string;
  readonly summary: string;
  readonly body: readonly BodyLine[];
  readonly size: number;
}
/** The entry's row with each element at its level (coalesced → one-line);
 *  undefined when every element is hidden and no abnormal stop shows it. */
export function entryRow(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxChars: number,
): EntryRow | undefined;

// src/view/view-block-lines.ts — moved from src/format/ (second user: the tree)
export function blockLines(…): string[]; // signatures unchanged
export function renderingLines(…): string[];

// src/view/tree-lines.ts
export interface TreeLineOptions {
  /** Replaces filter: `format tree` passes the presentation policy's lookup, `/tree`
   *  its lookup through atMostOneLine. */
  levelOf: (kind: ElementKind) => ExpansionLevel;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

// src/view/dag-lines.ts
export interface DagRow { …; readonly body: readonly BodyLine[] }
/** Body lines become DagLines (rowId undefined, graph text as prefix, the
 *  body text as label), wrap-continued lines included; `width` bounds the
 *  wrapping, since a body line's room depends on the row's graph columns. */
export function renderDagLines(
  rows: readonly DagRow[],
  leafId: string | null,
  width: number,
): DagLine[];
// DagLine and dagLineText unchanged.

// src/format/tree.ts
export interface TreeFormatOptions { // today: filter, width, omitUuids, sizes
  presentationPolicy: PresentationPolicy;
  fullTree: boolean;
  width: number;
  omitUuids: boolean;
  sizes: boolean;
}

// src/tui/transcript/transcript-levels.ts
export function transcriptLevel(
  kind: ElementKind,
  presentationPolicy: PresentationPolicy,
  toggles: TranscriptToggles,
): ExpansionLevel;
// Transcript's constructor takes presentationPolicy; interactive mode
// passes DEFAULT_POLICY.
```

Dependencies: `policyLevel` uses only `ElementKind` and `ExpansionLevel`;
`parseShow` uses `PRESETS`; `messageLevel`, `isCoalescableAssistant`,
`entryRow`'s callers and `transcriptLevel` call `policyLevel`.

## Data flow

- **CLI**: each `--show` argument → `parseShow` → a source;
  `policyFromFlags` → `[DEFAULT_SOURCE, ...sources]`.
- **Message sinks**: the presentation policy enters through
  `MessageFormatOptions.presentationPolicy`.
  `MessageFormatter.push` asks `isCoalescableAssistant(rendered, presentationPolicy)`;
  a run member joins the run, anything else flushes it and renders its
  blocks, each at `messageLevel(kind, presentationPolicy)` (undefined → skipped).
  `EventFormatter` hands the same options to its `MessageFormatter`.
- **`format tree`**: `--full-tree` picks the tree; `treeLines` calls, per
  row, `entryRow(entry, toolCalls, kind => policyLevel(presentationPolicy, kind),
  width)` and, for an undefined current leaf, again with `() =>
  "one-line"`; the rows (summary plus body) go to `renderDagLines` at
  `--width`, then each line through `dagLineText`.
- **`/tree`**: the same `treeLines` with the conversation lookup through
  `atMostOneLine`, so no row has a body.
- **Element kinds of user text**: `entryContent`'s `userTurn.isPrompt`
  (entries) or `isHumanPrompt` on the record (message sinks) reaches
  `userTurnElementKind`. Stored records carry `origin` and `version`
  because `entryToSessionMessage` copies them (live frames carry
  `origin` already); these are the fields by which that mapping differs
  from the SDK's `getSessionMessages`.
- **TUI**: `Transcript` holds `DEFAULT_POLICY`; every level it computes
  today through `transcriptLevel(kind, toggles)` it computes through
  `transcriptLevel(kind, presentationPolicy, toggles)`.

## Cost

- `policyLevel` scans every rule of every source per element per render:
  a handful of rules, negligible.
- Expanded tree bodies are unbounded by design (`tool:Read=expanded`
  prints whole files); wrapping at `--width` multiplies their line count.
- Review effort belongs on run membership in `format messages` (the most
  behaviour change) and on `renderDagLines`' body placement (graph
  columns must stay intact around branches and the leaf's reserved
  column).

## Edge cases

- `--show default` after other `--show` arguments resets them (its source
  holds `*`).
- A hidden tool hides its result and hook context in every sink (one
  kind).
- A run containing only hidden elements does not open
  (`isCoalescableAssistant` requires one contributing element).
- A tree row whose summary is empty because its only shown element is a
  body-only one cannot occur: every shown element has a one-line header.
- `--width` narrower than the label column: wrapping falls back to
  cutting (no continuation lines with zero text width).

## Non-goals

- Fold lines from clauses in `format messages` and the tree (stage 4).
- The toggles as presentation-policy edits (stage 4).
- The settings file's policy and `/settings` (stage 5).
- Collapsed or expanded rows, or preset cycling, in interactive `/tree`
  (follow-up after the presentation-policy work).
- `--show` for the TUI (stage 5, through settings).

# IMPLEMENTATION IDEAS

- Derisk with Anton (2026-10-16), all agreed:
  - Kind strings kebab-case; `assistant-text` over `text` for future
    maintainers; `compact-boundary` and `other` become kinds so presets
    can hide them.
  - One default for every sink; the tree rounds down to one-line instead
    of a tree-specific default. A larger default `format tree` is
    accepted: `--show conversation` gives the compact view, and further
    presentations become presets as Anton finds them.
  - `/tree` stays on `conversation`. Rewinding to a tool call is valid
    (normalization includes its result); the "valid pick target" comment
    on `passesFilter` is from an older rewind and goes with it.
  - Collapsed and expanded tree rows are in scope: exposure to how they
    look before interactive `/tree` gets per-row expansion.
  - `--show` on every message sink rather than YAGNI per command: the
    boundary "every message sink takes the presentation policy, `format entries` is a
    record dump" is clearer than per-command exceptions.
  - Runs stay per message: splitting one message's coalesced elements
    into a neighbouring run waits for stage 4's clause-built runs.
- `isHumanPrompt` picks the `origin` verdict or the pre-origin fallback by
  `entry.version`; without `version` it takes the fallback. Hence
  `entryToSessionMessage` copies `version` with `origin` (Anton,
  2026-10-16). Live frames (`prompt`, `tail`) carry `origin` but no
  `version`: check how live user frames are classified today and reuse
  that; stop and discuss if they would take the fallback.
- Anton was surprised `entryToSessionMessage` didn't already copy
  `origin`: it was written as an exact mirror of the SDK mapping.
- Body placement: renderdag's box-drawing renderer emits per row a `node`
  line, an optional `link` line, `term` lines and one repeatable
  `postAncestry` padding line; it never emits `postNode` (padding between
  node and links). Anton prefers body lines directly under the node,
  before the links, but that needs a `postNode` line; synthesizing one
  from the node line would re-derive column state renderdag owns.
  Accepted: renderdag's own layout. Revisit if renderdag gains `postNode`
  lines.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] Derisk with Anton (2026-10-16); type design and data flow approved.
- [x] Critique pass (2026-10-16), resolved with Anton: tree base source
      one-line (`ONE_LINE_DEFAULT_SOURCE`, `atMostOneLine`; `/tree`
      rounds its lookup); command output and compact summary collapsed in
      `format` accepted; `injected` kind; `entryToSessionMessage` copies
      `origin` and `version`; body lines in renderdag's layout
      (`renderDagLines` takes `width`); filled-in details confirmed (last
      equal-specificity match wins, `--show default` resets, wrap falls
      back to cutting, filter → `--show` map).
- [x] Anton's review (46972b0): the tree rounds the default source
      through `atMostOneLineSource` instead of a hard-coded one-line
      constant (stage 5's settings default rounds the same way); each
      `--show` stays its own source (later wins regardless of
      specificity); variables and fields named `presentationPolicy`;
      dropped the import restriction the layer DAG already enforces.
- [x] Anton approved the spec (2026-10-16; renamed `atMostOneLineSource`'s
      parameter to `policySource`).

## Implementation plan

Tracer order: policy core first (every sink needs it), then each sink.

- [x] I1. Stubs: `src/view/presentation-policy/` (policy.ts, show-arg.ts,
      presets.ts), `ElementKind` additions; `npm run ready` builds.
- [x] I2. `policyLevel`, `atMostOneLine(Source)`, `parseShow`, presets;
      tests (criteria 2, 3).
- [x] I3. TUI: `transcriptLevel(kind, presentationPolicy, toggles)`,
      `Transcript` ctor, `READ_ONLY_TOOLS` moved to presets.ts.
      I1+I2 landed together (the functions are a few lines each; stubs
      would have been throwaway). 8 tests in
      src/view/presentation-policy/policy.test.ts. `CONVERSATION_SOURCE` is
      exported for `/tree` (avoids a `PRESETS.get(…)!`).
      I3: `assistantExpansionLevels`/`userTurnExpansionLevels` also take
      `presentationPolicy`; `Transcript(container, presentationPolicy,
      showResolvedBoundary)`; tui-parity render-session passes
      DEFAULT_POLICY. Not yet run: TUI tests (blocked on I4's compile).
      I5 must add `injected` to `UserTurnExpansionLevels`.
- [x] I4. `format` sinks: `MessageFormatOptions.presentationPolicy`,
      `messageLevel`, run membership and call lines; `show-flag.ts` on
      format messages/events, prompt, tail; `--tool-results` removed.
      Full unit suite green (1035), TUI tests included. Decisions under
      Implementation-Time Decisions. Observed consequence of "coalesced
      outside a run renders at one-line": a failed Read/Grep breaks the run
      and its result renders `[Read → error: boom]` (was collapsed with
      the call's argument).
      Anton (2026-10-17): `commands` may depend on `view`
      (.dependency-cruiser.cjs); failed Read/Grep at one-line accepted.
- [x] I5. `injected`: `userTurnElementKind(view, isPrompt)`;
      `entryToSessionMessage` copies `origin` and `version`.
      Anton (2026-10-17): the pre-origin fallback is for historical session
      files only and never applies to live frames, which come from the
      pinned CLI. So `isHumanPrompt(stored: StoredUserMessage)` serves
      entries and stored message records (messages path), and new
      `isHumanFrame(frame)` decides live frames by `origin` alone (events
      path, TUI live frames). No SDK test is needed: a human live frame is
      one the daemon stamps itself (protocol-server/request-handlers.ts);
      any other frame fails closed to injected. TUI: `UserFrame.isPrompt`,
      `UserTurnComponent(views, isPrompt, levels)`,
      `UserTurnExpansionLevels.injected`. `userBody(content, isPrompt,
      options)`. Tests: entry-predicates.test.ts (stored record classifies
      like its entry; live frame never falls back), messages.test.ts
      (`injected=hidden`). `npm run ready` green.
- [x] I6. Tree: `entryRow(entry, toolCalls, levelOf, maxChars): EntryRow
      | undefined` (private `shownContent` keeps the shown elements; the
      glyph describes the whole entry), `TreeLineOptions.levelOf`,
      `FILTER_MODES`/`FilterMode`/`passesFilter` gone, `format tree
      --show/--full-tree` from `atMostOneLineSource(DEFAULT_SOURCE)`,
      `/tree` through `TREE_PRESENTATION_POLICY` and `atMostOneLine`.
      `blockElementKind` moved to element-kind.ts (second user). Tests:
      entry-view.test.ts (hiding, abnormal stop, absorbed kinds, origin,
      element-less entries), tree.test.ts (helper rounds every source;
      bare tree hides attachments; conversation shows AskUserQuestion and
      drops hidden thinking). `npm run ready` green. No `body` yet (I7).
- [x] I7. Tree bodies: `EntryRow.body` (private `entryBody`: each shown
      element's view body at its level, a result row keeping `"result"`
      blocks), `DagRow.body`, `renderDagLines(rows, leafId, width)`.
      Tests: dag-lines.test.ts (body beside the fork's link line then pad
      repeats, wrap at the label column, collapsed cut, leaf's reserved
      column blank, no-room fallback), tree.test.ts (`tool:*=expanded` on
      a branching tree). `npm run ready` green.
- [x] I8. Edit/Write expanded-only bodies: collapsed is the outcome
      (`nextLevelShowsMore: true`), expanded adds the diff / every numbered
      line. TODOs removed; tool-view.test.ts's `hangingBlock` renders at
      expanded, collapsed Write pinned. `npm run ready` green.
- [x] I9. Moved to stage 3.5 (stage-3.5-element-views.md, step 6), done
      there.
      Critical review (fresh-context sub-agent, during 3.5) found, open
      for Anton's decision:
      - R2a. The tree never shows Edit's diff or Write's preview: the
      call row has no result (args JSON body), and the result row keeps
      only "result" blocks while the diff/preview are "plain".
      - R2b. `compact-summary`, `compact-boundary` and `other` are ignored
      by the message sinks: `entryToSessionMessage` drops
      `isCompactSummary` (the summary prints as prompt/injected text,
      expanded); `renderControl` prints `[compaction…]` and system
      annotations unconditionally. Criterion 5's "compact summary
      collapsed" is not true.
      - R2c. A record whose elements are all hidden splits an open run in
      `format messages` (`--show thinking=hidden` turns `[thought; Read
        a, b]` into two blocks). Stage 4 rewrites runs.
      - R2d. Untested: Edit/Write expanded in `format messages`; `/tree`
      rows (criterion 8).
      - Fixed in 3.5: stale "filter" comments (entry-predicates.ts,
      build-tree.ts, tree-selector.ts) and DEFAULT_MESSAGE_FORMAT_OPTIONS'
      doc. Doc gap: Type design/Data flow still describe `entryRow`,
      `DagRow.body`, `isHumanPrompt`; Implementation-Time Decision 1's
      "until the sync" is stale (variadicParsedFlag synced). Original list: critical review (review.md), docs, overview WORK LOG. Still to
      do: grep docs/ and skills for `--filter`, `--tool-results`,
      `FILTER_MODES`, `passesFilter` (format-tree.md, tree-presentation.md,
      entry-views.md, the overview spec); the transcript test named
      "READ_ONLY_TOOLS without a bespoke view…"; a tree test for
      criterion 6's prompt/assistant-text bodies under `--show
      conversation`; final report says `core/generated/cli.ts` untouched.
- [x] R1. Anton's review (ece607a, 2026-10-18). Implemented (see
      Implementation-Time Decisions, "Review"); `npm run ready` green.
      TDCs in messages.ts/message-level.ts stay for stage 4. Coalescing (tree rounds
      coalesced to one-line; `format messages`' own runs and call lines;
      `messageLevel`) moves to stage 4, the next task:
      presentation-policy/stage-4-folds.md (preliminary). Remaining TDCs
      answered; type design approved (2026-10-18):
      - Tree order: visibility (levelOf only) → graph layout → render each
      row at its exact text width. `shownEntry(entry, toolCalls,
        levelOf): ShownEntry | undefined` ({glyph, size, shown content});
      `entryRendering(shownEntry, toolCalls, levelOf, maxChars):
        ViewRendering<string>` (views cut one-line/collapsed lines at
      maxChars; expanded and conversation lines stay whole). Replaces
      `entryRow`, `EntryRow`, `BodyLine`, `EntryView.summary`
      (→ `render`).
      - `DagRow.message: (textWidth) => readonly string[]` (first line on
      the node line); dag-lines does no wrapping. tree-lines prefixes
      the uuid, runs `blockLines` (src/view/view-block-lines.ts, moved
      back: entry-view no longer renders text, so no cycle) and wraps
      lines wider than textWidth. Placement in a helper.
      - `EXPANSION_LEVELS` beside `ExpansionLevel`; `KIND_BY_SHOW_STRING`;
      `--show` help generated; `UserTextKind` (prompt | injected)
      replaces `isPrompt`; pictl handoff for a variadic parsed flag;
      scripts/tui-parity/DEVIATIONS.md.

## Implementation-Time Decisions

- `showFlags.show` is a `variadicStringFlag`, and `policyFromFlags(base,
  flags: { show: readonly string[] })` parses through `parseShow`: the
  typed-flag helpers live in the synced `src/core/generated/cli.ts`, which
  has no variadic parsed flag. A malformed `--show` is a UsageError when
  the command runs, not at flag parsing.
  Review (Anton): upstream a `variadicParsedFlag` to pictl instead;
  handoff in docs/follow-ups/pictl-variadic-parsed-flag.md. Until the
  sync, `--show` stays a string flag parsed at run time.
- tail and prompt thread one `formatOptions: MessageFormatOptions` (the
  defaults plus the `--show` policy) beside `json` into `entrySink` and the
  events legs. `prompt --detach` rejects `--show` like the other stream
  flags.
- A message whose shown elements are all hidden prints no speaker header:
  `formatSdkMessage` returns undefined for an empty assistant body (an
  empty assistant message no longer prints a bare `== assistant ==`), and
  the messages path drops empty user and assistant blocks.
- In a run, a hidden tool call's successful result is absorbed silently
  like a clause call's (`CoalescedRun.silentCallIds`); a user record breaks
  a run on shown text only (`userBody`, not `userText`).
- A call line's head is `Name arg`, or the bare name for an empty argument;
  right-edge alignment counts the head plus the summary.
- An entry without elements (assistant with no blocks, user turn without
  views, tool-result entry without id-carrying results) counts as one
  element of its default kind (`assistantText`, `prompt`/`injected`,
  `tool:tool`), so `--full-tree --show all` keeps every row of `--filter
  raw`.
- A tool-result entry with some results hidden recomputes its failure mark
  from the shown results (a hidden failure doesn't mark the row).
- The current-leaf exemption now holds under every presentation policy (it
  was `conversation`'s assistant leaf only): `user-only`-style policies
  show the leaf row, and `treeLines` no longer resolves a hidden leaf to
  its nearest visible ancestor.
- `format entries` calls `shownEntry`/`entryRendering` with every element
  at one-line (`EVERY_ELEMENT_LEVEL`): it dumps every record.

- Review (Anton, 2026-10-18), superseding the type design's `EntryRow`
  and `DagRow.body`: the depcruise cycle (view-block-lines in src/view/
  importing the entry-view barrel that its user entry-view.ts belongs to)
  meant entry-view was rendering text, a sink's job. Entry views now
  return a `ViewRendering<string>` (`entryRendering`), and
  `src/view/view-block-lines.ts` is the plain-text sink renderer for
  `format` and the tree. The tree renders after layout: `shownEntry`
  decides visibility from `levelOf` alone, renderdag lays out the rows,
  then `DagRow.message(textWidth)` renders each row at its exact text
  column. Views cut one-line and collapsed lines to `maxChars` (headers
  are cut there too: a joined header could overshoot by one per part);
  tree-lines passes the column minus `NESTED_BLOCK_INDENT` and wraps
  what is still wider (expanded and conversation lines) with pi-tui's
  `wrapTextWithAnsi`. dag-lines only places message lines (`rowLines`,
  renderdag's PrefixLinesToText). A wrapped line's continuation starts
  at the label column, not at the block's own indent.
- Conversation blocks (`isConversation`) are never cut, at any level:
  sinks never cut a user's or assistant's words.
- Review: `isPrompt` booleans became `UserTextKind = "prompt" |
  "injected"` (core/session/entry-predicates.ts; the names are the text's
  element kinds): `userTextKind` (stored records, was `isHumanPrompt`),
  `frameTextKind` (live frames, was `isHumanFrame`), `textKind` fields
  on `EntryContent`'s userTurn, `UserFrame` and `UserTurnComponent`.
- Review: `EXPANSION_LEVELS` (expansion-level.ts) is the source of
  `ExpansionLevel`; `KIND_BY_SHOW_STRING` and `SHOW_FLAG_HELP`
  (show-arg.ts) generate the `--show` help and errors from the kind
  table, presets and levels.
- Write's 10-line preview and its `… +N lines` marker are gone: expanded
  shows every line, collapsed none (spec: preview expanded only). The
  scripts/tui-parity write-preview capture still shows claude's truncated
  preview; clauctl no longer reproduces it. Listed in
  scripts/tui-parity/DEVIATIONS.md (new, Anton's review: the accepted
  deviations to expect when the SDK is bumped and parity re-run).
