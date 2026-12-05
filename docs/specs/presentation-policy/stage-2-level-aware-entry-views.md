# Stage 2: level-aware entry views — one classification, block views at every level

> Status: **spec** (2026-10-14; revised 2026-10-16). Overview: docs/specs/presentation-policy.md
> (Decisions: Levels and the policy, Absorption; IMPLEMENTATION IDEAS:
> "Stage 2 derisk"). Predecessor:
> presentation-policy/stage-1.5-level-aware-views.md.

# SPEC

## Problem

Stage 1.5 made `ToolView` render at `one-line | collapsed | expanded`. The
rest of an entry cannot:

- `EntryView.summary` produces one line and nothing else, so prompts,
  assistant text, thinking and attachments have no collapsed or expanded
  form for a later policy to choose.
- Two render paths classify the same session entry separately:
  `entryViewFor` (tree, `/tree`, `format entries`) reads raw content
  blocks; the TUI's `Transcript.appendEntry` special-cases compact
  boundary/summary, hook context, `queued_command` and `local_command`,
  then casts the entry through `entryToSessionMessage` (which drops
  attachments, `isCompactSummary`, non-boundary system entries) into the
  live SDK path. They share only `ToolView` and `AttachmentView`.
- The block conversions in `sdk-render.ts` (`renderAssistant`,
  `userTurnViews`, `toolResultsOf`) take SDK messages, which is why the
  entry path needs the cast.
- The shared rendering lives in `src/format/`, which is named after the
  `clauctl format` command; `tui` depends on `format` to reach it.

## Definitions

- **Block**: one rendered part of an entry: a `RenderBlock` (text,
  thinking, toolCall), a `RenderToolResult`, a `UserTurnView`, or an
  attachment payload. These types exist today.
- **Block view**: a function or view object rendering a block at a
  `ShownLevel`: `ToolView.render`, `textRendering`,
  `userTurnRendering`, `attachmentRendering`.
- **Element kind**: `ElementKind`, what the TUI's levels (and stage 3's
  policy) map to an `ExpansionLevel`. A typed value; `tool:Bash` is only
  its rendering in flags and settings (stage 3).
- **Coalesced clause**: a view's contribution to a coalesced line
  (`read 2 files`, `Thought for 4s`). The host merges the clauses of a
  run of consecutive coalesced elements into one line and adds its
  decoration (the expand hint), as it adds gutters and ids at other
  levels. A view **declines** to coalesce by returning no clause; its
  rendering is then the level it chose instead.
- **Run**: a maximal sequence of consecutive TUI items whose renderings
  all have clauses (or render to nothing: an empty assistant message).
- **Entry content**: `EntryContent`, the data the one classification
  (`entryContent`) extracts from a session entry: its blocks and the
  facts its glyph needs.
- **Absorption** (overview Decisions): an absorbed entry (a tool result,
  a hook context, a steered prompt's `queued_command`) renders with its
  absorbing entry: in the TUI inside the absorbing entry's component;
  in the tree as its own row.
- **Collapsed text**: the first `COLLAPSED_TEXT_LINES` (5) source lines
  of a text block. Normally text is expanded; collapsed exists for
  scanning a conversation at a reduced level (stage 4's ctrl+shift+o).

## Success criteria

1. Phase A: `npm run ready` passes with the `DEPENDENCY_DAG` rows
   `tui: [view, core]`, `format: [view, core]`, `view: [core]`; no file
   under `src/tui/` imports `src/format/`, and no file under `src/view/`
   imports `src/format/` or `src/tui/`. Phase A changes no behaviour: no
   test changes beyond import paths.
2. Every block kind renders at every `ShownLevel` through a block view;
   text kinds collapse to 5 source lines with `nextLevelShowsMore` set
   when lines remain. At `coalesced`, thinking and settled non-error tool
   calls give a clause; every other block declines.
3. `entryContent` is the only classification of a session entry: the
   tree, `format entries` and the TUI's `appendEntry` all start from it;
   `entryViewFor`, `entry-user-views.ts` and the TUI's use of
   `entryToSessionMessage` are gone.
4. The tree and `format entries` output is byte-identical to before
   (their tests unchanged), except where the WORK LOG lists an intended
   difference.
5. The TUI's rendering is unchanged (overview criterion 5) except for
   the intended differences under "Fold runs": its levels come from
   `transcriptLevel(kind, toggles)`, which mirrors today's toggles; runs
   are found from clauses (`isFoldable`, `ToolItem.hasHookContext` and
   the `"label"` level are gone); its tests pass unchanged except for the
   component constructor and setter signatures and those differences.
6. `format messages` and `format events` text, thinking and user text go
   through the block views; their output is byte-identical (tests
   unchanged) except the intended differences under "`format
   messages`".
7. The `sdk-render.ts` conversions take message content, not SDK
   messages; no parallel message-taking variants remain.

## Phase A: `src/view/` (pure move)

`src/view/` holds the rendering shared by the TUI and `format`.

<!-- dprint-ignore -->
| From                                                                                                                               | To                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `format/style.ts`, `glyphs.ts`, `render-types.ts`, `sdk-render.ts`, `dag-lines.ts` (and their tests)                               | `view/` (same names)                 |
| `format/entry-view/`                                                                                                               | `view/entry-view/`                   |
| `ExpansionLevel` (`entry-view/tool-view/tool-view.ts`)                                                                             | `view/entry-view/expansion-level.ts` |
| `format/tree.ts`: `FILTER_MODES`, `FilterMode`, `TreeLineOptions`, `passesFilter`, `treeLines` (and private helpers only they use) | `view/tree-lines.ts`                 |
| `format/tree.ts`: `TreeFormatOptions`, `formatSnapshotDocument`                                                                    | stay                                 |
| `format/api-messages/`                                                                                                             | `core/api-messages/`                 |

`api-messages` reconstructs the API request from session entries (a core
model, not presentation); the entry views need it and `view` cannot
import `format`.

`DEPENDENCY_DAG` (`.dependency-cruiser.cjs`):

```js
"main.ts": ["app.ts", "core"],
"app.ts": ["commands", "core"],
commands: ["tui", "format", "core"],
tui: ["view", "core"],
format: ["view", "core"],
view: ["core"],
"core/api-messages": ["core/session", "core/uuid.ts", "core/generated/util.ts"],
// core/* rows unchanged
```

The cruiser's header comment cites this spec beside
format-tui-layering.md. Doc comments naming moved paths are updated.

## Phase B: type design

### Conversions take content (`view/sdk-render.ts`)

Signature changes, no new siblings. Parameters keep the SDK's content
types (`BetaMessage` for `SDKAssistantMessage.message`, `MessageParam`
for `SDKUserMessage.message`, both in @anthropic-ai/claude-agent-sdk's
sdk.d.ts):

```ts
/** was (message: SDKAssistantMessage) */
export function renderAssistant(
  content: BetaMessage["content"],
  stopReason: BetaMessage["stop_reason"],
): RenderAssistant;
/** was (message: SDKUserMessage) */
export function userText(content: MessageParam["content"]): string;
/** was (message: SDKUserMessage) */
export function userTurnViews(content: MessageParam["content"]): UserTurnView[];
/** `toolResultsOf(message)` is removed — callers pass
 *  `message.message.content, message.tool_use_result`. `toolUseResult`
 *  stays `unknown`: the wire's per-tool payload, runtime-checked by its
 *  readers (RenderToolResult). */
export function toolResultsOfContent(
  content: MessageParam["content"],
  toolUseResult: unknown,
): RenderToolResult[];
```

Session entries are untrusted JSON: `entryContent` is the one place an
entry's `message` becomes these types, narrowed by discriminant as far
as the conversions read it (an assistant's `content` an array of records
with a string `type`; a user's a string or such an array), the same
trust `entryToSessionMessage`'s cast extends today, now in one checked
function. An entry failing the check classifies as `other`.

`entryToSessionMessage` keeps its `MessageProjector` caller.

### Levels (`view/entry-view/expansion-level.ts`)

The overview's five levels are `ExpansionLevel`: one ladder, hidden at
the bottom.

```ts
export type ExpansionLevel =
  | "hidden"
  | "coalesced"
  | "one-line"
  | "collapsed"
  | "expanded";

/** Every block view's level parameter: a hidden element is never
 *  rendered; its host skips it after narrowing. */
export type ShownLevel = Exclude<ExpansionLevel, "hidden">;
```

### Element kinds (`view/entry-view/element-kind.ts`)

```ts
export type ElementKind =
  | { readonly kind: "prompt" }         // prompt and contextTag views
  | { readonly kind: "command" }        // slashCommand, bashInput and their outputs
  | { readonly kind: "assistantText" }
  | { readonly kind: "thinking" }
  | { readonly kind: "compactSummary" }
  /** A call with what it absorbed: its result and hook context. */
  | { readonly kind: "tool"; readonly name: string }
  | { readonly kind: "attachment"; readonly type: string };
```

Every element has a concrete kind (a tool always has its name). Stage 3
adds the kinds the TUI has no level for (compact boundary, other) and a
separate pattern type for policy rules (`tool:*`: no name), with the
parse/render to and from `tool:Bash`; within one source an exact pattern
beats its family, which beats `*`.

**Hook context** is absorbed by its tool and always shown with it: a tool
holding hook context never coalesces. It is (usually) what the user typed
approving or rejecting the call, so that call stands on its own and the
text is shown. A deliberate exception to "every element's level is
settable" (Anton, 2026-10-16).

### Rendering shape (`view/entry-view/view-rendering.ts`)

Generalizes stage 1.5's `ToolBlock`/`ToolRendering` (`ToolBlock` is
renamed `ViewBlock` at every use).

```ts
export interface ViewBlock {
  readonly text: string;
  /** "result": a ⤷ block; "plain": unstyled, every line hanging;
   *  "markdown": assistant text (the TUI renders it, format prints it);
   *  "thinking": thinking text (TUI: dim italic markdown). */
  readonly kind: "result" | "plain" | "markdown" | "thinking";
  readonly isConversation?: true;
}

export interface ViewRendering<H> {
  readonly header: H;
  /** Empty at "one-line", and at "coalesced" with a clause. */
  readonly body: readonly ViewBlock[];
  /** At "coalesced": the element's clause. Absent when the view declines;
   *  header and body are then the level the view chose instead. */
  readonly coalescedClause?: CoalescedClause;
  /** Rendering at the next level up would show more; false at "expanded". */
  readonly nextLevelShowsMore: boolean;
}

/** The host merges a run's clauses of equal `kind` by adding their
 *  amounts and phrasing the sum with the first clause's phrase, in order
 *  of first appearance. A tool's amount is 1 (`read 2 files`); thinking's
 *  is its seconds, undefined without a duration (`Thought`), and a sum is
 *  undefined only when every amount is. */
export interface CoalescedClause {
  /** The element's kind: `{kind: "tool", name}` from
   *  `ToolViewContext.toolName`, `{kind: "thinking"}`. */
  readonly kind: ElementKind;
  readonly amount: number | undefined;
  readonly phrase: (amount: number | undefined, style: Style) => string;
}

export type ToolRendering = ViewRendering<ToolHeader>;

/** Text kinds: `header` is the one-line form, undefined above one-line
 *  (the body carries the text; no separate header line). */
export type TextRendering = ViewRendering<string | undefined>;

export interface TextViewContext {
  /** Bounds the one-line header's scan of the text. */
  readonly maxChars: number;
  /** A thinking block's duration (its entry's timestamp delta), phrased
   *  by its clause at "coalesced". */
  readonly thinkingSeconds?: number;
}
```

### Tool views (`view/entry-view/tool-view/`)

`ToolView.render` takes a `ShownLevel`. `foldLabel` leaves the interface:
each view passes its phrase to `renderCoalesced`, and the default view
phrases `used <toolName> N times`. `displayThinkingSeconds` moves from
`tui/transcript/thinking.ts` to `text-view.ts` (thinking's phrase).

```ts
export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  /** The tool's name: its clause's kind and the default view's phrase. */
  readonly toolName: string;
}
// Every context builder passes it: tool-execution.ts, format/tool-text.ts
// (FORMAT_CONTEXT becomes per call), the permission dialog.

// default-tool-view.ts
/** A "coalesced" rendering: with a settled non-error result, the
 *  one-line rendering plus a clause of amount 1 and kind
 *  `{kind: "tool", name: context.toolName}` (nextLevelShowsMore true);
 *  otherwise (pending, an error) the view declines with
 *  `collapsedRendering`. */
export function renderCoalesced(
  context: ToolViewContext,
  oneLineRendering: ToolRendering,
  result: RenderToolResult | undefined,
  collapsedRendering: ToolRendering,
  phrase: (count: number, style: Style) => string,
): ToolRendering;
```

### Text views (`view/entry-view/text-view.ts`)

```ts
export const COLLAPSED_TEXT_LINES = 5;

/** one-line: oneLinePrefix(text, maxChars); collapsed: the first
 *  COLLAPSED_TEXT_LINES source lines; expanded: all of it. coalesced:
 *  thinking gives its clause (amount thinkingSeconds) over the one-line
 *  header; markdown and plain decline with their one-line rendering. */
export function textRendering(
  text: string,
  kind: "markdown" | "thinking" | "plain",
  level: ShownLevel,
  context: TextViewContext,
): TextRendering;
```

### User-turn views (`view/entry-view/user-turn-view.ts`)

```ts
/** prompt, contextTag: textRendering(…, "plain"). slashCommand, bashInput:
 *  header only (`/name args`, `! cmd`) at every level. commandOutput,
 *  bashOutput: a "result" block — collapsedOutputSummary at collapsed,
 *  the full output at expanded. Declines coalesced with the one-line
 *  rendering. Calls textRendering. */
export function userTurnRendering(
  view: UserTurnView,
  level: ShownLevel,
  context: TextViewContext,
): TextRendering;
```

### Attachments (`view/entry-view/attachment-view/attachment-rendering.ts`)

`AttachmentView<P>.header` is unchanged.

```ts
/** header: `<type>: <view header>` (`<type>` when the view's header is
 *  empty). Body: collapsed, one ⤷ line (collapsedOutputSummary of the
 *  joined wire texts); expanded, the wire texts as a "result" block;
 *  empty when the CLI renders the attachment to nothing (`wireTexts`
 *  undefined). Declines coalesced with the one-line rendering (which
 *  attachments coalesce is stage 3's audit). Calls
 *  attachmentViewFor(type).header. */
export function attachmentRendering(
  type: string,
  payload: unknown,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
  context: TextViewContext,
): TextRendering;
```

### Classification (`view/entry-view/entry-content.ts`)

```ts
export type EntryContent =
  | { readonly kind: "compactBoundary"; readonly preTokens: unknown; readonly postTokens: unknown }
  | { readonly kind: "compactSummary"; readonly text: string }
  | {
      readonly kind: "userTurn";
      /** isPromptEntry: human-typed (idle or steered). */
      readonly isPrompt: boolean;
      readonly views: readonly UserTurnView[];
      readonly interruptMarker: string | undefined;
      /** Tool results beside the text: an interrupt during a tool call is
       *  `[tool_result, text "[Request interrupted…]"]`. */
      readonly results: readonly RenderToolResult[];
    }
  | {
      readonly kind: "assistant";
      readonly message: RenderAssistant;
      /** Every content block is thinking or redacted_thinking (which
       *  RenderAssistant drops). */
      readonly thinkingOnly: boolean;
      readonly abnormalStopReason: string | undefined;
    }
  | { readonly kind: "toolResults"; readonly results: readonly RenderToolResult[] }
  | {
      readonly kind: "attachment";
      readonly type: string;
      readonly payload: unknown;
      /** renderAttachmentEntry's texts; undefined when the CLI renders the
       *  attachment to nothing. */
      readonly wireTexts: readonly string[] | undefined;
    }
  | { readonly kind: "other"; readonly summary: string };

/** The one classification, first match wins: compact boundary → compact
 *  summary → prompt (isPromptEntry, incl. queued_command) → attachment →
 *  system/local_command (userTurn) → tool-result-only user → user with
 *  text (userTurn) → assistant → other. Calls renderAssistant,
 *  userTurnViews, toolResultsOfContent, renderAttachmentEntry. */
export function entryContent(entry: SessionEntry): EntryContent;
```

Hook context is an `attachment` like any other (the tree's row comes
from `hookAdditionalContextView`); the TUI attaches it to its tool by
reading the payload with `hookAdditionalContext` (core/session/file.ts),
as today.

`isMeta` and `isSidechain` are not kinds: the tree shows such entries,
the TUI hides them (`transcriptShows`).

### Entry views (`view/entry-view/entry-view.ts`)

The tree and `format entries` stay one-line sinks; their rows are built
from the block views at `one-line`.

```ts
export interface EntryView<C extends EntryContent> {
  /** Reads content for the variants: failed result, thinking-only
   *  assistant, attachment rendered to nothing. */
  glyph(content: C): string;
  /** Joins the one-line headers of the entry's blocks (an assistant's
   *  thinking, tool calls, then text or its abnormal stop reason). */
  summary(content: C, toolCalls: ReadonlyMap<string, ToolCall>, maxChars: number): string;
  /** Model-visible chars; reads the raw entry where content loses detail
   *  (non-text tool-result parts). */
  size(entry: SessionEntry, content: C): number;
}

type EntryViews = {
  readonly [K in EntryContent["kind"]]: EntryView<Extract<EntryContent, { kind: K }>>;
};

export interface EntryRow {
  readonly glyph: string;
  readonly summary: string;
  readonly size: number;
}

/** The single entry point for tree-lines.ts and entries.ts. Calls
 *  entryContent, then the kind's EntryView. */
export function entryRow(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
): EntryRow;
```

`entryViewFor` and the per-classification `EntryView` constants are
replaced by one `EntryViews` record.

### TUI levels (`tui/transcript/transcript-levels.ts`)

The stand-in for stage 3's policy lookup, taking the kind the way the
policy will (`level(kind)`); stage 3 replaces it without touching a
caller.

```ts
// TODO(presentation policy stage 3): replace with the policy's level(kind).

export interface TranscriptToggles {
  readonly toolsExpanded: boolean;
  readonly showThinking: boolean;
  readonly compactSummaryExpanded: boolean;
}

/** tool (READ_ONLY_TOOLS): expanded with toolsExpanded, else collapsed
 *  with showThinking, else coalesced. tool (others), command: expanded
 *  with toolsExpanded, else collapsed. thinking: expanded with
 *  showThinking, else coalesced. compactSummary: expanded with
 *  compactSummaryExpanded, else collapsed. prompt, assistantText:
 *  expanded. attachment: hidden (TODO(stage 3): the per-type audit;
 *  e.g. file reads coalesced). */
export function transcriptLevel(
  kind: ElementKind,
  toggles: TranscriptToggles,
): ExpansionLevel;

/** False for isMeta and isSidechain entries. */
export function transcriptShows(entry: SessionEntry): boolean;
```

`TranscriptElementLevels` and `TranscriptElement` are gone.
`assistantExpansionLevels(toggles)` and `userTurnExpansionLevels(toggles)`
stay, calling `transcriptLevel`.

### TUI components

Components take `ExpansionLevel` and render nothing at hidden; they pass
the view a `ShownLevel`. Booleans become levels:

```ts
// tool-execution.ts
setExpansionLevel(level: ExpansionLevel): void;          // was setExpanded(expanded: boolean)
// user-turn.ts
constructor(views: readonly UserTurnView[], expansionLevels: UserTurnExpansionLevels);
setExpansionLevels(expansionLevels: UserTurnExpansionLevels): void;        // was setExpanded(expanded: boolean)
export interface UserTurnExpansionLevels {
  readonly prompt: ExpansionLevel;
  readonly command: ExpansionLevel;
}
// user-command.ts
setExpansionLevel(level: ExpansionLevel): void;          // was setExpanded(expanded: boolean)
// compact-summary.ts — collapsed and expanded keep today's renderings
setExpansionLevel(level: ExpansionLevel): void;          // was setExpanded(expanded: boolean)
// assistant-message.ts
constructor(message?: RenderAssistant, expansionLevels?: AssistantExpansionLevels, …);
setExpansionLevels(expansionLevels: AssistantExpansionLevels): void;       // was setHideThinkingBlock(hide: boolean)
export interface AssistantExpansionLevels {
  readonly text: ExpansionLevel;
  readonly thinking: ExpansionLevel;
}
setThinkingSeconds(seconds: number | undefined): void;   // was setHiddenThinkingLabel(label: string)
// attachment.ts (new): an attachment other than hook context
constructor(content: Extract<EntryContent, { kind: "attachment" }>, level: ExpansionLevel);
setExpansionLevel(level: ExpansionLevel): void;
```

Each component that can join a run says how:

```ts
/** The component's clauses in a run: empty when it renders nothing (it
 *  joins any run unseen); undefined when it stands alone. */
coalescedClauses(): readonly CoalescedClause[] | undefined;
```

- `AssistantMessageComponent`: undefined while streaming, with visible
  text or a visible stop reason (`length`, `error`, `aborted`), or with
  thinking above coalesced; otherwise its thinking blocks' clauses (`[]`
  for an empty message). The `Transcript` sets its seconds when it
  appends it. Thinking at coalesced in a message that
  stands alone renders in the message as `hiddenThinkingLabel(seconds)`
  ("Thought for 4s (ctrl+t to show)", today's form), which moves from
  `thinking.ts` into the component.
- `ToolExecutionComponent`: `[]` at hidden; undefined while it holds hook
  context (and it renders coalesced as collapsed then) or while pending
  under `hiddenWhilePending` (today's behaviour: that call is not
  foldable); otherwise the view's clause, or undefined when the view
  declines.
- `AttachmentComponent`: `[]` at hidden, otherwise undefined.

`thinking.ts` keeps `hasThinking` only (`displayThinkingSeconds` moves
to text-view.ts, `hiddenThinkingLabel` to assistant-message.ts).

`ToolItem.hasHookContext` and `AssistantItem.thinkingSeconds` go (the
component holds both facts). A new `AttachmentItem {kind: "attachment",
component: AttachmentComponent}` joins `TranscriptItem`.

`AssistantMessageComponent` renders `textRendering` bodies: `"markdown"`
→ pi-tui `Markdown`, `"thinking"` → dim italic `Markdown`. Its
mirror-diffing header comment goes: rendering improvements arrive through
the pi-tui package, the component keeps only layout. `UserMessageComponent`
and `UserCommandComponent` render `userTurnRendering` output.

### Transcript (`tui/transcript/transcript.ts`)

`appendEntry` returns early unless `transcriptShows(entry)`, then switches
on `entryContent(entry)`. The private `appendAssistant` and `appendUser`
take a frame either source builds:

```ts
interface AssistantFrame {
  readonly uuid: UUID;
  readonly parentToolUseId: string | null;
  readonly apiMessageId: string | undefined;
  readonly timestampMs: number | undefined;
  readonly rendered: RenderAssistant;
}

interface UserFrame {
  readonly uuid: UUID | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  readonly interruptMarker: string | undefined;
  readonly views: readonly UserTurnView[];
  readonly results: readonly RenderToolResult[];
}
```

`TimeTracker` takes timestamps instead of messages:

```ts
stamp(atMs: number | undefined): void;
secondsSincePrevious(atMs: number | undefined): number | undefined;
/** ISO timestamp → ms; undefined when absent or unparseable. */
export function timestampMs(timestamp: unknown): number | undefined;
```

`entry-user-views.ts` is deleted.

`appendEntry`'s `attachment` case: hook context goes to its tool as
today; any other attachment becomes an `AttachmentItem` in the entry's
part, keyed by its uuid like every entry item, at
`transcriptLevel({kind: "attachment", type}, …)`. The toggle setters set
every item's level, attachments included.

### Fold runs (`tui/transcript/coalesced-line.ts`, was `fold-run.ts`)

```ts
/** The item's clauses; undefined for user turns and plain items. */
export function itemClauses(item: TranscriptItem): readonly CoalescedClause[] | undefined;

/** One run as a single grey line: the merged clauses (see
 *  CoalescedClause) joined by ", ", first letter capitalized, `hint` cut
 *  in; undefined with no clauses. */
export function coalescedLineComponent(
  clauses: readonly CoalescedClause[],
  hint: string,
): Component | undefined;
```

`rebuild` collects runs of items with defined `itemClauses` and adds
`coalescedLineComponent` in their place; there is no global folding
condition, the levels decide. The hint is `keyHint("app.tools.expand", "to expand")`
while tools are collapsed, else `keyHint("app.thinking.toggle", "to show")`
(TODO(presentation policy stage 4): the toggles become policy edits and
choose the hint). `applyThinkingLabel` goes.

**Intended differences** (criterion 5):

- Clauses are ordered by first appearance; today thinking's comes first.
- With tools expanded and thinking hidden, thinking-only messages
  coalesce: consecutive ones merge into one grey run line
  (`Thought for 6s (ctrl+t to show)`), where today each shows its own
  italic in-message label.

### `format messages` (`format/messages.ts`)

```ts
// format/message-level.ts. TODO(presentation policy stage 3): replace with the policy.
/** Tools: from --tool-results; thinking: one-line; the rest expanded. */
export function messageLevel(kind: ElementKind, options: MessageFormatOptions): ShownLevel;
```

`assistantBody` and `userBody` (`format/sdk-message.ts`, shared with
`format events`) render assistant text and thinking through
`textRendering`, user text through `userTurnViews` →
`userTurnRendering` (kind from `userTurnElementKind`), as lines via
`renderingLines` (`format/view-block-lines.ts`, beside `blockLines`).
Coalesced runs are unchanged (stage 4).

Intended differences (Anton, B5):

- Thinking prints its one-line summary, `[thinking] <prefix>`
  (`thinkingSummary`, shared with entry rows), not a bare `[thinking]`.
- User text with command tags prints its views (`/model opus`,
  `⤷ output`), not the raw tags.
- A whitespace-only assistant text block prints nothing.
- A plain prompt's leading and trailing whitespace is trimmed (review;
  `userTurnViewsFromText` trims plain text, as in the TUI).
- Tree and `format entries`: an assistant's text blocks join with a
  space, not concatenated (review).

## Data flow

- Live SDK message → sdk-render conversions (content) → `AssistantFrame`
  / `UserFrame` → `Transcript` → component at its `transcriptLevel` →
  block views → lines.
- Session entry, TUI → `transcriptShows` → `entryContent` → frame → as
  above. Compact boundary, compact summary and hook context (an
  `attachment` whose payload `hookAdditionalContext` reads) take their
  existing `Transcript` paths.
- Session entry, tree and `format entries` → `entryRow` → `entryContent`
  → `EntryViews[kind]` → block views at `one-line` → row.
- `MessageRecord` → sdk-render conversions → block views at
  `messageLevel` → `MessageFormatter` lines.
- TUI rebuild → `itemClauses` per item (the component renders its view
  at coalesced) → runs → `coalescedLineComponent`.

## Cost

- `entryContent` runs once per entry per render, as `entryViewFor` does
  today. It computes `wireTexts` eagerly for attachments (today only
  sizing does).
- One-line text headers scan at most `maxChars` (`oneLinePrefix`).
- A TUI toggle re-renders every component, as today's `setExpanded`.
- Each rebuild asks every item for its clauses: a tool view render per
  tool item at coalesced (other levels answer without rendering), where
  `isFoldable` read fields. A coalesced tool view renders its one-line
  and collapsed forms too (`renderCoalesced`); read-only tools' renders
  are small. Attachment entries become (hidden) items, each retaining
  its content including `wireTexts`.
- `textRendering` trims the whole text before its bounded one-line
  prefix; the prefix bounds emitted characters, not characters scanned.
- Review focus: the `Transcript` frame refactor (resolved/pending parts,
  stream finalization, `renderedUuids`), covered by
  `transcript.test.ts`. Phase A is large and mechanical; the cruiser and
  the type checker verify it.

## Non-goals

- The policy, kind patterns and their string forms, `--show`, presets
  (stage 3).
- `format messages`' coalesced runs through clauses (stage 4; they
  coalesce Bash with its command, which the TUI does not).
- Rendering tree rows above one-line (interactive per-entry expansion in
  `/tree`).
- Which attachment types show, and at which level (stage 3's audit).

# IMPLEMENTATION IDEAS

- Phase A first, as its own commit; phase B builds on it.
- `entryContent`'s order must reproduce `entryViewFor`'s glyphs exactly
  (criterion 4); the existing entry-view tests pin them.
- The live path checks `expectedSummaryUuid` before building a
  `UserFrame` (a live compact summary is a user message the frame does
  not model); the entry path gets `compactSummary` from `entryContent`.
- Decided (Anton, 2026-10-14): `system/local_command` entries become
  `userTurn` in the tree too, an intended criterion-4 difference (log it
  in the WORK LOG with the test change). They are the CLI's local slash
  commands (empirical: /context, /login): one entry holds the
  `<command-name>` tags, the next the `<local-command-stdout>` output
  (bang commands arrive as user messages with `<bash-input>` instead).
  They are on the wire (to-api-messages.ts keeps them). The TUI shows
  them as user turns (`entryUserViews`); the tree showed `· system:
  local_command` and now shows the user-text glyph and `/context`.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] Derisk with Anton (2026-10-13/14): five levels, absorption, one
      classification returning data, content-level conversions,
      `src/view/`, D1–D5 (overview IMPLEMENTATION IDEAS "Stage 2 derisk"),
      `TranscriptElement`, eager `wireTexts`.
- [x] Spec review, TDC round 6a29ae1 (2026-10-14): typed conversions
      (narrowing in `entryContent`), no `commands → view` edge, no
      `hookContext` variant, coalesced rendering left to stage 4,
      `local_command` → `userTurn`.
- [x] Phase A: move to `src/view/`, `core/api-messages/`, DAG
      (2026-10-14). `npm run ready` passes; no `tui → format` or
      `view → format|tui` imports; tests changed in import paths only.
      Also updated: eslint barrel rules, generate.ts's output path, SDK
      test and script imports, update-claude-agent-sdk skill paths,
      docs/follow-ups/dependency-dag-dot.md's DAG draft.
- [x] Phase B: content-level conversions (sdk-render.test.ts fixtures
      now content casts).
- [x] Phase B: view rendering, text, user-turn, attachment views.
      Direct tests: text-view.test.ts, user-turn-view.test.ts;
      `attachmentRendering` through the entry views at one-line.
- [x] Phase B: `entryContent`, `EntryViews` (`ENTRY_VIEWS`), `entryRow`;
      tree and entries; `entry-view-for.ts` deleted. `npm run ready`
      passes. **Intended difference** (criterion 4): user-text rows with
      command tags show the block views' one-line form — `/compact`,
      `Compacted` — instead of the raw `<command-name>…` /
      `<local-command-stdout>…` text (tree.test.ts "command echoes…",
      "summary: user text…"; entry-view.test.ts "user text that is not a
      prompt").
- [x] Phase B: TUI levels (`transcript-levels.ts`), component setters
      (`setExpansionLevel`/`setExpansionLevels`), `Transcript` frames, `TimeTracker`
      timestamps; `entry-user-views.ts` deleted. `npm run ready` passes;
      tests changed in setter calls and time-tracker's fixture only.
- [x] Phase B: TUI components render through `textRendering` /
      `userTurnRendering`; `assistant-message.ts` leaves
      scripts/update-ports.sh (custom, pi lineage). `npm run ready`
      passes; tests changed in constructor/setter calls only
      (cached-lines.test.ts, tool-execution.test.ts).
- [x] Design revision (Anton, TDC round 41bc3b7, 2026-10-16): no
      stage-2 code that stage 4 deletes. `coalesced` and `hidden` join
      `ExpansionLevel` (views take `ShownLevel`); typed `ElementKind`
      replaces `TranscriptElement`/`TranscriptElementLevels`;
      `transcriptLevel(kind, toggles)` is the policy's stand-in;
      read-only tools coalesced; coalesced clauses from the views replace
      `isFoldable` and `"label"`; clauses ordered by appearance; hook
      context always shown, its tool never coalesced; attachments get
      items and a component, hidden until stage 3's audit. String kinds
      (`tool:Bash`) and patterns: stage 3.
- [x] Revision: `ExpansionLevel`/`ShownLevel`, `ElementKind`
      (+ `sameElementKind`), `CoalescedClause`, `renderCoalesced`
      (+ `usedToolPhrase`), `ToolViewContext.toolName`; every block view
      at coalesced; format's `toolResults` is a `ShownLevel`. View and
      format layers typecheck; TUI pending.
- [x] Revision: `transcriptLevel(kind)`, `coalescedClauses` on the
      components, `AttachmentComponent`/`AttachmentItem`,
      `coalesced-line.ts`, `rebuild`; TDCs in transcript-levels.ts and
      assistant-message.ts removed. `npm run ready` green (1018 tests).
      The one test change is an intended difference: the "late second
      arrival" baseline test now asserts the merged 2s + 3s = "Thought
      for 5s" run line (a backwards baseline would give 7s).
- [x] Critical review (fresh-context reviewer, 2026-10-16). Fixed:
      malformed text/thinking/tool_use blocks crashed entry rows
      (`isWellFormedBlock`, test added); `hidden` leaked output in
      `CompactSummaryComponent`, the tool's subagent hint and assistant
      spacing; tool clause discovery rendered at non-coalesced levels;
      hook-context attachments also became items, and a re-delivered
      attachment duplicated its item (`firstRender`); attachment items
      separated a command from its live output (`lastUserTurnItem` skips
      them); the write-only `toolItems` map and `ToolItem.name/view/
      result`; an error/aborted stop with tool calls broke a run though
      it renders nothing; stale comments and docs. `npm run ready` green
      (1020 tests). Open: output differences beyond the recorded ones
      (see the next item).
- [x] `coalesced-line.test.ts`: clause merging (amount sums, undefined
      amounts, first-appearance order, first phrase) and the per-render
      hint. Stage 2 closed.
- [x] Anton approved (2026-10-16) two output differences the review found.
      (1) Tree/`format entries`: an assistant's text blocks join with a
      space ("hello world"), before concatenated ("helloworld"). (2)
      `format messages`/`events`: a plain prompt's leading and trailing
      whitespace is trimmed (`userTurnViewsFromText` trims plain text).
- [x] Phase B: `format messages` through the views. Spec gap found:
      no view level gives today's bare `[thinking]`, and raw user text
      through the views needs `userTurnViews`. Anton chose thinking at
      one-line and user text through its views (intended differences
      under "`format messages`"); `format events` shares both through
      `assistantBody`/`userBody`. `npm run ready` green.

## Implementation-Time Decisions

- **`coalescedLineComponent(clauses, hint: () => string | undefined)`.**
  `rebuild` chooses the hint by toggle and passes a thunk. The line
  re-reads `keyHint` on each render, as the fold line did, so a
  keybinding change shows without a rebuild.
- **`AttachmentComponent`'s visible layout is provisional**: grey,
  indented 2, after one blank line. No attachment renders visibly before
  stage 3's per-type audit, which designs the layout. A shown attachment
  offers no clause, so it breaks a run.
- **The toggle setters reapply attachment levels**
  (`applyAttachmentLevels`). `transcriptLevel` ignores the toggles for
  attachments today, but the levels stay correct when stage 3 makes
  them depend on the toggles.
- **`keyHint(keybinding, text)` replaces `expandHint(text)`** (TDC round
  348a569). The thinking hints (the run line with tools expanded, the
  standalone "Thought for Ns" label) name `app.thinking.toggle`'s current
  key, not a literal ctrl+t; unbound, the label shows without a hint.
- **`messageLevel` takes an `ElementKind`** (not the spec's string
  union), like `transcriptLevel`, and lives in `format/message-level.ts`
  because `sdk-message.ts` needs it and `messages.ts` imports
  `sdk-message.ts`.
- **Format's text widths are `DEFAULT_FORMAT_WIDTH`**: the thinking
  prefix and user-turn one-line headers. `--max-tool-arg-chars` stays
  tool-only; the `[thinking]` label sits outside the bound, as in entry
  rows.
- **A hook-context attachment is absorbed only** (no `AttachmentItem`);
  other attachments get one item, rendered once (`firstRender`).
- **`hidden` beats hook context**: a hidden tool renders nothing; hook
  context forces collapsed only over coalesced. No toggle hides a tool
  today.
- **Runs break at the resolved/pending boundary**, as fold runs did.
- **`EntryView.summary` takes the raw entry** for its cwd (tool headers
  abbreviate paths); `toolResults.anyFailed` counts a failed tool_result
  without an id, which `results` cannot carry; assistant string content
  is one text block (the API's shorthand).
- **`appendUserMessage` builds the frame before checking
  `expectedSummaryUuid`**: it needs the frame's `parentToolUseId` and
  `uuid`; the frame is cheap.
- **`attachmentRendering` is exported from the entry-view barrel** for
  `AttachmentComponent`.

- **`format-api-messages.ts` → `format/api-messages.ts`, not
  `core/api-messages/`.** It is the text presentation of `clauctl format
  api-messages`, with one user (`commands/format.ts`); the Phase A
  rationale for `core/api-messages` ("a core model, not presentation")
  covers `to-api-messages`, `compare-api-messages` and
  `render-attachment` only. Named like its siblings `format/messages.ts`,
  `format/tree.ts`.
- **`format/tree.ts` re-exports `FILTER_MODES`.** `commands/format.ts`
  needs it for `--filter`'s choices, and `commands` has no `view` edge
  (TDC round 6a29ae1). Alternative: a `commands → view` edge for this
  one constant.
- **`treeLines`'s two direct tests stay in `format/tree.test.ts`.** They
  share that file's entry fixtures, and the rest of `treeLines`'
  behaviour is tested through `formatSnapshotDocument`; moving them
  would split or duplicate the fixtures, beyond Phase A's "import paths
  only". Phase B's tree work (`entryRow`) is the natural point to
  revisit.
- **Entry-side user frames stamp the `TimeTracker` for every `userTurn`
  and `toolResults` entry**, including a steer's `queued_command`
  attachment and `system/local_command`, which previously did not stamp.
  The live dequeue echo already stamped the steer, so file and live now
  agree. A user entry `entryContent` classifies as `other` (no text, not
  tool-result-only) no longer stamps or applies results; no observed
  entry has that shape.
- **`appendEntry` reads the API message id from the raw entry** for
  `AssistantFrame.apiMessageId`: it is stream bookkeeping, not
  classification, so `EntryContent` does not carry it.
- **`resolve` checks `transcriptShows`** before re-rendering: an isMeta
  user entry classifies as `userTurn`, where `entryToSessionMessage`
  excluded it.
- **Frames and their builders live in `tui/transcript/transcript-frames.ts`**
  (`messageAssistantFrame`, `entryAssistantFrame`, `messageUserFrame`,
  `entryUserFrame`), not in transcript.ts: the file would otherwise near
  the 1000-line ceiling, and the four builders show that both sources
  produce one frame shape.
- **`assistantExpansionLevels(toggles)` and `userTurnExpansionLevels(toggles)` live in
  `transcript-levels.ts`** beside `transcriptLevel`, as pure functions
  of the toggles.
- **`UserMessageComponent(view: PromptView, level)` with `setExpansionLevel`;
  `UserCommandComponent(commandView: CommandView | undefined)`.** The
  spec's "render `userTurnRendering` output" needs the views, not
  pre-formatted text; the command line's formatting now exists only in
  `user-turn-view.ts`. `setOutput(text)` keeps taking the text (the
  `Transcript` joins a message's output views) and renders it as a
  `commandOutput` view.
- **One-line text headers in the TUI**: the user components bound the
  scan by the render width; `AssistantMessageComponent` scans all of it
  (`ONE_LINE_SCAN`) and draws the header with pi-tui `TruncatedText`,
  since `updateContent` does not know the width. No toggle produces
  one-line yet. Collapsed text shows no expand hint; that is stage 4's
  ctrl+shift+o.
- **`permissionDialog` takes `Omit<ToolViewContext, "toolName">`** and
  adds the request's tool name itself: its callers hold the request, and
  a permission view never renders coalesced.
- **`appendEntry` tracks cwd for compact boundaries too.** The old early
  return before `trackCwd` was ordering, not a rule; a daemon-written
  boundary carries the context's cwd (set-context.ts).
