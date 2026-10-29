# Stage 4a, step 4: one run grouping, one element step; events without runs

Status: superseded before implementation by
docs/specs/presentation-policy/elements-as-data.md (2026-10-29), which
takes over its surviving pieces.
Parent: docs/specs/presentation-policy/stage-4-folds/4a-format-runs.md
(steps 1–3; its SPEC, Data flow and decisions hold here unless this spec
says otherwise). The last step of 4a; 4b (tree fold rows) follows.

# SPEC

## Problem

Steps 1–3 left `format` and the TUI with near-duplicate logic that
src/view/ should own, and with types that hide what they hold:

- "Consecutive clauses form one run; anything else ends it" is written
  three times: the TUI's `rebuild` (src/tui/transcript/transcript.ts),
  `MessageFormatter.printSlots` and `assistantBody`
  (src/format/sdk-message.ts). The TUI, `format messages` and the tree
  (4b) are meant to share coalescing through src/view/.
- `pushAssistant` (`format messages`) and `assistantBody` (`format
  events`) each walk an assistant message's elements with the same
  per-element rule.
- `RenderableElement` has an object field named `kind` (the repo's `kind`
  is a string discriminant), erases each view's header type
  (`ViewRendering<unknown>`, so `elementLines` casts it back by kind), and
  carries no call id, so `pushAssistant` zips elements by index with
  `rendered.content`.
- `MessageFormatter`'s release rule, the reason `format messages` can be
  append-only, is a private method readable only by opening the class.
- `renderMessageBlocks`' `"assistant"` case is dead: `push` routes
  assistant records to `pushAssistant` first.
- `format events` coalesces within a record. A reader of `format events`
  wants every event on its own; a run line such as "Read 2 files" hides
  which files (Anton, 2026-10-29).

## Success criteria

1. `format messages`, `format tree`, `format entries` and the TUI are
   unchanged: their existing tests pass unchanged, except
   src/tui/transcript/coalesced-line.test.ts, which adjusts to
   `coalescedLineComponent`'s parameter type (its "no clauses: no line"
   case becomes run-segments.test.ts's "no empty run").
2. `format events` (and `tail`/`prompt --type events`) changes only as in
   "Output differences (`format events`)", each pinned by a test.
3. `runSegments` is the only code that groups clauses into runs: the
   accumulators in `rebuild`, `printSlots` and `assistantBody` are gone.
4. `plainAssistantElements` and `elementLines` are gone; `assistantSlots`
   (messages) and `assistantBody` (events) render elements only through
   `elementOutput`; nothing in src/format/ casts a rendering to
   `ToolRendering` or `TextRendering`.
5. No code pairs elements with `rendered.content` by index.
6. `releaseSlots` and `runSegments` have unit tests of their own.
7. `holdsPendingCall` replaces the three inline pending-call checks.
8. `renderMessageBlocks` takes no assistant messages.

## Output differences (`format events`)

Every element prints at its policy level, raised to at least one-line
(`eventsLevel`): assistant elements, tool results and user-turn parts.

1. Hidden and coalesced elements print at one-line: a coalesced Read
   call prints its one-line header (`[Read: a.ts]`), not `[Reading 1
   file]`; thinking prints its one-line summary, not a run line.
2. No run lines: two coalesced calls in one record print two lines.
3. A result prints at its call's level raised to one-line, never as a
   run of one.

This supersedes the parent's difference 8 and its "Data flow (`format
events`, `formatSdkMessage`)". The `--show` help of the commands that
print events (`format`, `tail`, `prompt`) says that events show hidden
and coalesced elements at one-line.

## Decisions

- **A view renders at the level asked for or higher, never lower**
  (Anton, 2026-10-29). Whether it declines depends on its content (an
  error result, blank text), so no test can establish the rule; it is
  stated on `ViewRendering` and checked where `format` renders.
- **Any element may decline** (Anton, 2026-10-29): asked for coalesced,
  a view may return a higher level. Format code handles a decline
  wherever it renders at coalesced, including a pending call printed with
  no result (no view declines there today): the element's lines end the
  run and print in its message's block. A decline never throws; a
  rendering below the requested level is a broken view, and
  `elementOutput` throws.
- **`format events` does not coalesce**: it rounds every level up to at
  least one-line (Anton, 2026-10-29), so `--show` there chooses only
  between one-line, collapsed and expanded. It uses no slots and no runs.
- **`RenderableElement` stores its discriminant once**: the element's own
  `kind` (`"thinking" | "assistantText" | "tool"`, the values of
  `ElementKind`'s variants), and the policy key is derived
  (`renderableElementKind`). TS does not narrow an object through a
  nested discriminant (`element.elementKind.kind`), so the discriminant is
  top-level. `ElementKind` does not absorb `render`: it is the policy's
  key, built with no element behind it (`--show`, clause merge keys,
  attachments, user-turn parts).
- **`RenderBlock` keeps `type`**: it mirrors pi-ai's content blocks so the
  pi-lineage TUI components stay diffable against upstream
  (src/view/render-types.ts).
- **The release rule stays in src/format/**: only `format messages` is
  append-only; the TUI rebuilds and the tree renders whole.
- **Placement stays a `MessageFormatter` method**: its decisions belong
  to the view (clause or decline) and to the formatter's
  `joinedResults`.
- **One `blockId` per assistant message**: the new id after each run slot
  is redundant (block grouping merges only consecutive slots, and a run
  always sits between).
- **Session entries in events** stay identity lines, never rendered
  through views; what the line says is docs/follow-ups/events-session-entries.md.

## Type design

src/view/element-view/expansion-level.ts:

```ts
/** The levels that render a header: every shown level above coalesced. */
export type HeaderedLevel = Exclude<ShownLevel, "coalesced">;
```

src/view/element-view/view-rendering.ts: `ViewRendering`'s doc comment
states that a rendering is at the level asked for, or higher when the
view declines, never lower.

src/view/element-view/renderable-element.ts:

```ts
/** One element of an assistant message and its element view's rendering
 *  at a level, bound to the element's input. Not a `…View`: the view
 *  family's `render` takes the input. */
export type RenderableElement =
  | {
      readonly kind: "thinking";
      readonly render: (level: ShownLevel) => TextRendering;
    }
  | {
      readonly kind: "assistantText";
      readonly render: (level: ShownLevel) => TextRendering;
    }
  | ToolElement;

export interface ToolElement {
  readonly kind: "tool";
  readonly toolName: string;
  readonly toolCallId: string;
  readonly render: (level: ShownLevel) => ToolRendering;
}

/** The element's key in the presentation policy. */
export function renderableElementKind(element: RenderableElement): ElementKind;
```

`assistantElements` (assistant-elements.ts) keeps its signature and
builds these variants. `ToolElement`, `renderableElementKind` and
`HeaderedLevel` are exported from src/view/element-view/index.ts.

src/view/element-view/run-segments.ts (new):

```ts
export type RunSegment<Item> =
  | { readonly kind: "run"; readonly run: CoalescedRun }
  | { readonly kind: "item"; readonly item: Item };

/** Items in order, consecutive clauses merged into runs: an item whose
 *  clauses are undefined stands alone and ends the run; an empty list
 *  joins the run and adds nothing. */
export function runSegments<Item>(
  items: readonly Item[],
  clausesOf: (item: Item) => readonly CoalescedClause[] | undefined,
): RunSegment<Item>[];
```

`isCoalescedRun` moves here, unexported (no other caller builds a run),
and leaves index.ts; `runSegments` and `RunSegment` are exported from
index.ts. `CoalescedRun` and `coalescedLine` stay in coalesced-line.ts.

src/tui/transcript/coalesced-line.ts:

```ts
export function coalescedLineComponent(
  run: CoalescedRun,
  hint: () => string | undefined,
): Component;
```

src/format/element-output.ts (new):

```ts
/** An element at a level as `format` prints it: its clause, or its lines
 *  at the level its view rendered at. */
export type ElementOutput =
  | { readonly kind: "clause"; readonly clause: CoalescedClause }
  | {
      readonly kind: "lines";
      readonly level: HeaderedLevel;
      readonly lines: string[];
    };

/** Throws when the view renders below `level` (a broken view). */
export function elementOutput(
  element: RenderableElement,
  level: HeaderedLevel,
  maxToolArgChars: number,
): ElementOutput & { readonly kind: "lines" };
export function elementOutput(
  element: RenderableElement,
  level: ShownLevel,
  maxToolArgChars: number,
): ElementOutput;
```

src/format/message-run.ts (keeps its name; `ClauseSlot`, `HeldLinesSlot`
and `RunSlot` unchanged):

```ts
export const ASSISTANT_HEADER = "== assistant ==";

/** A block of `format messages` output: a speaker header (undefined for
 *  role-neutral blocks) and a body. */
export interface FormatBlock {
  readonly header: string | undefined;
  readonly body: string;
}

export interface PendingCallSlot {
  readonly kind: "pendingCall";
  readonly element: ToolElement;
  /** Its message's block, where its lines print if its view declines. */
  readonly blockId: number;
}

export function holdsPendingCall(slots: readonly RunSlot[]): boolean;

export interface SlotRelease {
  readonly released: readonly RunSlot[];
  readonly open: RunSlot[];
}

/** The slots that print now: the longest prefix ending at a lines slot,
 *  before the first pending call and, while one is pending, before the
 *  first lines slot awaiting its result. */
export function releaseSlots(slots: readonly RunSlot[]): SlotRelease;

/** The slots as blocks: a pending call gives what it renders at
 *  coalesced now; each run prints one run line under ASSISTANT_HEADER;
 *  consecutive lines slots with one blockId and header print as one
 *  block. */
export function slotBlocks(
  slots: readonly RunSlot[],
  maxToolArgChars: number,
): FormatBlock[];

/** An assistant message's elements at their policy levels: hidden or
 *  lineless adds nothing, a coalesced call a pending slot, a clause a
 *  clause slot, other lines a lines slot under ASSISTANT_HEADER in
 *  `blockId` (a call's awaiting its result); then the error line. */
export function assistantSlots(
  rendered: RenderAssistant,
  elementContext: Pick<AssistantElementContext, "thinkingSeconds" | "resultOf">,
  blockId: number,
  options: MessageFormatOptions,
): RunSlot[];
```

`FormatBlock` replaces messages.ts's `RenderedBlock`; `ASSISTANT_HEADER`
moves from messages.ts. `PendingCallSlot.toolCallId` goes (the element
carries it).

src/format/sdk-message.ts:

```ts
/** The level an element prints at in `format events`: its policy level,
 *  at least one-line, so every element shows on its own. */
export function eventsLevel(
  policy: PresentationPolicy,
  kind: ElementKind,
): HeaderedLevel;

// Take the level lookup instead of reading options.presentationPolicy:
export function userBody(
  content: SDKUserMessage["message"]["content"],
  textKind: UserTextKind,
  levelOf: (kind: ElementKind) => ExpansionLevel,
): string;
export function toolResultText(
  result: RenderToolResult,
  formatState: FormatState,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxToolArgChars: number,
): string | undefined;
```

`assistantBody` keeps its signature and is events-only.

src/format/messages.ts: `renderMessageBlocks(message: Exclude<SDKMessage,
SDKAssistantMessage>, …)`, its `"assistant"` case deleted.

Dependencies (no cycles): element-output ← message-run ← messages;
element-output ← sdk-message. The tree's `elementsBody` reads
`levelOf(renderableElementKind(element))`.

## Data flow

- **TUI `rebuild`**: per part, `runSegments(part, itemClauses)`; a run
  adds `coalescedLineComponent(run, hint)`, an item its component.
- **`elementOutput`**: narrows on `element.kind`, renders at `level`;
  a coalesced rendering gives its clause (throws when `level` was above
  coalesced), any other its lines at `rendering.level` (tool through
  `toolRenderingLines`, thinking with `thinkingSummary`, text through
  `renderingLines`).
- **`format messages`**:
  - `assistantSlots`: `assistantElements` with plain style, no cwd, the
    default width and `elementContext`; per element at its policy level:
    hidden adds nothing; a tool at coalesced adds a pending slot;
    otherwise `elementOutput` gives a clause slot, or (when it has lines)
    a lines slot, a tool's awaiting its `toolCallId`'s result. Then
    `[error: …]` as a lines slot.
  - `slotBlocks`: each pending slot becomes what
    `elementOutput(element, "coalesced")` gives (a clause slot, or a lines
    slot in its `blockId` that ends the run); `runSegments` over the
    result (a clause slot gives its clause, a lines slot ends the run); a
    run becomes one `runLine` block, consecutive lines slots with one
    `blockId` and header one block.
  - `pushAssistant`: timestamps as today, `registerToolCalls`, appends
    `assistantSlots(…, this.nextBlockId++, …)`, then `release()`.
  - `release()`: `releaseSlots(openSlots)`; `slotBlocks(released)`
    through `this.block()` (header suppression, separators); `openSlots`
    becomes `open`. `flushRun` prints every slot the same way.
  - `placeResult`: finds slots by `element.toolCallId`; the joined
    decision is `elementOutput(element, "coalesced", …)` with the result
    joined; on a decline the call prints alone through
    `elementOutput(element, output.level, …)` (lines by the overload),
    then its result slot.
  - `push` and `absorbResults` ask `holdsPendingCall`; user text and
    results take `levelOf = (kind) => policyLevel(policy, kind)`.
  - The formatter keeps the stream state: separators, header suppression,
    timestamps, `formatState`, block ids, `joinedResults`.
- **`format events`** (`formatSdkMessage`): `levelOf = (kind) =>
  eventsLevel(policy, kind)` for user text and results. `assistantBody`:
  `registerToolCalls`; per element of `assistantElements` (plain style,
  no cwd, the default width, no thinking time, no results),
  `elementOutput(element, eventsLevel(policy, renderableElementKind(
  element)), …)`'s lines; then `[error: …]`; joined by `\n`.

## Tests

- src/view/element-view/run-segments.test.ts: an empty clause list joins
  a run and adds nothing; undefined ends it; no empty run; items and runs
  keep their order.
- src/format/message-run.test.ts: `releaseSlots` (a pending call holds
  what follows it; a lines slot awaiting its result blocks release only
  while a call is pending; trailing clauses stay open); `slotBlocks` (one
  block per blockId run of lines slots, a run line between, a declining
  pending call's lines in its message's block).
- src/format/events.test.ts and sdk-message.test.ts: the events output
  differences 1–3 (the tests of the parent's difference 8 change to
  them).

## Cost

None at runtime that matters. Review effort: `slotBlocks` replacing
`printSlots` (block grouping), the per-message `blockId`, and the events
differences.

## Non-goals

- Tree fold rows (4b).
- `format messages` user-turn parts keep their own clause handling (user
  turns joining runs is deferred in the parent spec).
- Session entries in events (docs/follow-ups/events-session-entries.md).

# IMPLEMENTATION IDEAS

- `eventsLevel` raises by the order of `EXPANSION_LEVELS`.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-29: derisked with Anton; the parent's four structure items
      reframed around what they remove (`runSegments` shared with the
      TUI); pure placement dropped, release extracted; type design
      approved; spec written.
- [x] Anton's TDCs (2026-10-29), resolved and removed: a view never
      renders below the requested level (stated on `ViewRendering`; a
      violation throws; no test, since declining depends on content);
      `format events` rounds every level up to at least one-line and drops
      slots and runs, so message-run.ts keeps its name and takes
      `assistantSlots` (no assistant-slots.ts); no AGENTS.md naming line.
      Session entries in events went to a follow-up.
- [ ] Task 1: `HeaderedLevel`, the `ViewRendering` rule;
      `RenderableElement` union, `ToolElement`, `renderableElementKind`;
      `assistantElements` and `elementsBody`.
- [ ] Task 2: `runSegments`; the TUI's `rebuild` and
      `coalescedLineComponent`.
- [ ] Task 3: `elementOutput`; message-run.ts (`releaseSlots`,
      `slotBlocks`, `holdsPendingCall`, `assistantSlots`);
      `MessageFormatter` on them; `renderMessageBlocks` narrowed.
- [ ] Task 4: events: `eventsLevel`, `userBody`/`toolResultText` on
      `levelOf`, `assistantBody` without runs; the `--show` help; tests of
      the events differences.
- [ ] Task 5: unit tests (run-segments, message-run); `npm run ready`.
- [ ] Critical review (spec skill's review.md)

## Tensions
