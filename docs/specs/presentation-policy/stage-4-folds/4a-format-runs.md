# Stage 4a: runs in `format` from the views' clauses

Status: steps 1–3 implemented, reviewed and committed; step 4 specced
in 4a-format-runs/step-4-structure.md. Stage overview:
docs/specs/presentation-policy/stage-4-folds.md (its Decisions hold here).

# SPEC

## Problem

`format messages` decides on its own what a run is and what it says:
`MessageFormatter` absorbs whole assistant messages whose shown thinking
and tool calls are all coalesced or one-line (`isCoalescableAssistant`),
lists tool args per tool name (`[thought for 4.3s; Read a, b]`), and
prints one-line calls inside the run with an aligned result column
(`[Bash cmd → 3L, 45B]`). `messageLevel` (src/format/message-level.ts)
turns coalesced into one-line for the rest of `format`. The TUI instead
builds runs from the views' `CoalescedClause`s. 4a makes `format messages`
build runs the TUI's way, from the same views and the same merge code.

## Success criteria

1. `format messages` builds every run line from the views' clauses
   through `coalescedLine`; src/format/ holds no clause or run text of its
   own (`CoalescedRun`, `CoalescedToolClauses`, `CoalescedCallLine`,
   `isCoalescableAssistant`, `coalescedCallArg`, `toolClauses`,
   `callLineHead`, `callLineWidth`, `renderRunLines` deleted).
2. `message-level.ts` is deleted; `format` reads levels with
   `policyLevel`.
3. The TUI's run text comes from `coalescedLine`
   (`coalescedLineComponent` keeps only its components: spacer, grey,
   hint); the TUI's output is unchanged except for pending clauses (step 3).
4. The assistant entry view and `format` take an assistant message's
   elements from `assistantElements`; `format tree` and `format entries`
   output is unchanged.
5. The output differences below are the only changes to `format messages`
   output, each pinned by a test in src/format/messages.test.ts.
6. The TDCs at src/format/messages.ts (5) and src/format/message-level.ts
   (2) are resolved and removed.

## Output differences (`format messages`)

With `--show thinking=coalesced --show 'tool:Read=coalesced'
--show tool:Grep=coalesced` (thinking took 4s):

```
== assistant ==
[Thought for 4s, read 2 files, used Grep 1 time]
```

(today: `[thought for 4.0s; Read a, b; Grep TODO]`).

1. Run lines are `[` + `coalescedLine(clauses, PLAIN_STYLE)` + `]`.
2. A one-line call prints its own line from its view (`oneLineHeader`,
   the result summary once the result is in) and breaks the run; the
   `→ 3L, 45B` column and its padding go.
3. Runs form per element, not per message: an assistant message with
   coalesced thinking and collapsed text prints a run line, then the text.
4. Several thinking blocks in one message render one per block, as the
   entry view does (today they are joined into one).
5. A coalesced call whose result is an error: the run so far prints, then
   the call alone at collapsed, then the result block; later calls of the
   same run continue in a new run.
6. A coalesced call still pending when the run is flushed joins the run
   with its pending clause (`reading 1 file`, step 3); its result prints
   later as a run of one (`[Read 1 file]`), or at collapsed on error.
7. Lines that break a run are held back while an earlier call of the
   run waits on its result (Anton, 2026-10-20), so the call still
   coalesces; a held call's result prints right after that call. With
   `tool:Bash=one-line`, one message calling Read, Bash, Read, Bash
   prints (blocks separated by blank lines):

   ```
   [Thought for 1s, read 1 file]
   [Bash: ls]
   [Bash: 2 lines, 7 bytes]
   [Read 1 file]
   [Bash: wc -l a.ts]
   [Bash: 3 a.ts]
   ```

   A run line flushed inside a record prints as its own block, so a
   blank line separates it from the record's next lines, as the TUI's
   spacer does (Anton, 2026-10-20).

## Step 3: pending clauses and rendered levels (Anton, 2026-10-21)

Problem: a coalesced element is outside every run only when its view
declines. For a pending call that is an artifact of `format` printing
before the result arrives, and `format` then guesses the level the view
declined to (`printedLevel`, collapsed) for its line rules and for the
result printed apart from its call.

Decisions:

- **A rendering states its level.** Element views' renderings carry the
  level they are at: the level asked for, or the one the view chose when
  it declined. Callers decide on `rendering.level`; nothing outside the
  view knows which level a view declines to. `printedLevel` goes.
  `ViewRendering` is a union discriminated on `level`, each variant
  holding only its level's fields (Anton, 2026-10-21).
- **A pending tool call gives a clause** in the present tense: Read
  `reading N files`, Edit `editing N files`, Write `writing N files`,
  Bash `running N commands`, Agent `running N agents`, every tool on the
  generic phrase `using Name N times`. A settled non-error result gives
  the past-tense clause as today; an error still declines to collapsed.
  The tool element renders once, with its result if it has one, so where
  call and result share a run only the result's clause counts.
- **Blank thinking keeps its element** (scrubbed thinking:
  docs/follow-ups/scrubbed-thinking.md): `thinkingView` gives its clause
  for blank text too, and the TUI's blank-thinking filter
  (assistant-message.ts `coalescedClauses`) goes, so every sink shows
  that thinking happened (Anton, 2026-10-21).
- **Controls and records that print nothing are held** while the run
  holds a pending call (`queued_input`; `stream_event`), controls as
  lines slots with no header, so they no longer flush a pending call;
  `result` and printing system records still flush it (Anton,
  2026-10-21).
- **Attachments coalesce**: an attachment view gives a clause naming its
  type, `2×token_usage` for two. Consumers make no assumption about the
  level a view renders at (Anton, 2026-10-21); user turns joining runs is
  deferred.
- **Renames** (from the review, in this step): `PrintedSlot` →
  `HeldLinesSlot` (kind `"lines"`), its `toolCallId` →
  `awaitedResultCallId`, the clause slot named `ClauseSlot`,
  `MessageFormatter.run` → `openSlots`, `formatAssistantElements` →
  `plainAssistantElements`.
- **Pending and settled clauses never merge**: `[Read 1 file, reading 1
  file]`. The merge key is the clause's kind and its pending state.
- **Sinks:** the TUI's run line says `reading 1 file` while a coalesced
  call runs (today the call shows collapsed until its result). `format
  events` prints `[Reading 1 file]` at the call's record and `[Read 1
  file]` at the result's (no runs across records; superseded by step 4,
  where events prints both at one-line). In `format messages`
  a pending slot gives its pending clause only when the run is flushed
  before the result.

Step 4: the review's structure items, reframed around shared run
grouping; its own spec,
docs/specs/presentation-policy/stage-4-folds/4a-format-runs/step-4-structure.md.

Output differences (on top of 1–7):

8. `format events`: a coalesced call prints its pending clause in its
   record's run; its result prints as a run of one, or at collapsed on
   error (today both print at collapsed). Superseded by step 4: events
   does not coalesce; hidden and coalesced print at one-line.
9. A result whose call printed outside its run (a pending clause, or
   events) prints at its call's policy level, rendered with its call's
   view: at coalesced a run of one.

Type design:

```ts
// src/view/element-view/view-rendering.ts
/** An element view's rendering at `level`: the level asked for, or the
 *  one the view chose when it declined to coalesce. Each level carries
 *  only what it shows: a clause at coalesced, no body at one-line, and
 *  no `nextLevelShowsMore` at expanded. */
export type ViewRendering<H> =
  | { readonly level: "coalesced"; readonly coalescedClause: CoalescedClause }
  | {
      readonly level: "one-line";
      readonly header: H;
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "collapsed";
      readonly header: H;
      readonly body: readonly ViewBlock[];
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "expanded";
      readonly header: H;
      readonly body: readonly ViewBlock[];
    };

export interface CoalescedClause {
  readonly kind: ElementKind;
  /** The element is still in progress (a call awaiting its result);
   *  merges only with clauses of the same kind and the same `pending`. */
  readonly pending: boolean;
  readonly amount: number | undefined;
  readonly phrase: (amount: number | undefined, style: Style) => string;
}

// src/view/entry-view/entry-view.ts: an entry's elements render each at
// its own level, so its rendering has no level.
export interface EntryRendering {
  readonly header: string;
  readonly body: readonly ViewBlock[];
  readonly nextLevelShowsMore: boolean;
}

// src/view/element-view/tool-view/tool-view.ts
export interface ToolPhrases {
  readonly settled: (count: number, style: Style) => string;
  readonly pending: (count: number, style: Style) => string;
}

// src/view/element-view/tool-view/shared-renderings.ts: the generic
// renderings the tool views delegate to (collapsedOutputSummary,
// resultSummaryHeader, renderOneLine, withHeader, and these two);
// default-tool-view.ts keeps only defaultToolView.
export function renderCoalesced(
  context: ToolViewContext,
  result: RenderToolResult | undefined,
  collapsedRendering: ToolRendering,
  phrases: ToolPhrases,
): ToolRendering;
export function usedToolPhrases(toolName: string): ToolPhrases;  // was usedToolPhrase

// src/format/tool-text.ts: the level comes from the rendering
export function toolRenderingLines(
  toolName: string,
  rendering: ToolRendering,
  maxChars: number,
  isError: boolean,
): string[];

// src/format/sdk-message.ts: printedLevel deleted
export function elementLines(
  kind: ElementKind,
  rendering: ViewRendering<unknown>,
  maxToolArgChars: number,
): string[];
```

Data flow changes:

- `MessageFormatter`: flush renders a pending slot at coalesced and
  merges its (pending) clause into the run line; `callAlone` and
  `callLevels` go. A result whose call is not pending in the run renders
  through its call's view at the call's policy level with the result,
  and prints a run line when it gives a clause, else its lines at
  `rendering.level`. The decline of a joined result (an error) replaces
  the pending slot with the call and result lines at `rendering.level`.
- `assistantBody` (events): a pending call's clause joins its record's
  run; results as in `MessageFormatter`.
- `coalescedLine` merges by kind and `pending`.
- Readers narrow on `level` before reading a field: `toolRenderingLines`
  and `elementLines` (format), `computeLines` (TUI tool-execution.ts),
  `elementsBody` (tree; a coalesced element adds no body and no
  "shows more", as today in effect). Views drop `body: []` at one-line
  and `nextLevelShowsMore: false` at expanded; `renderCoalesced` no
  longer takes the one-line rendering (a clause carries no header).
- TUI: the coalesced run takes a running call's pending clause; check
  that the run line updates when the result arrives (the item renders
  again).

## Type design

src/view/element-view/renderable-element.ts (moved from
entry-view/element-bodies.ts, renamed from `EntryElement`):

```ts
/** One element of a message: its kind (for the policy lookup) and its
 *  element view's rendering at a level. Not a `…View`: it pairs an
 *  element with a rendering already bound to its input, and is no member
 *  of the view family, whose `render` takes the input. */
export interface RenderableElement {
  readonly kind: ElementKind;
  readonly render: (level: ShownLevel) => ViewRendering<unknown>;
}
```

src/view/element-view/assistant-elements.ts:

```ts
export interface AssistantElementContext {
  readonly cwd: string | undefined;
  readonly maxChars: number;
  readonly style: Style;
  /** The message's thinking duration (its timestamp delta). */
  readonly thinkingSeconds?: number;
  /** A call's result as far as the sink knows it; undefined while
   *  pending. */
  readonly resultOf: (toolCallId: string) => RenderToolResult | undefined;
}

/** One element per content block, in order: thinking (thinkingView),
 *  text (markdownTextView), tool call (toolViewFor(name), rendered with
 *  resultOf(id) at the time `render` is called). */
export function assistantElements(
  rendered: RenderAssistant,
  context: AssistantElementContext,
): RenderableElement[];
```

src/view/element-view/coalesced-line.ts (the merge moved from
src/tui/transcript/coalesced-line.ts's `mergedPhrases`):

```ts
/** A run's clauses: a run has at least one. */
export type CoalescedRun = readonly [CoalescedClause, ...CoalescedClause[]];
export function isCoalescedRun(
  clauses: readonly CoalescedClause[],
): clauses is CoalescedRun;

/** A run's clauses merged (see CoalescedClause), joined by ", ", first
 *  letter capitalized. */
export function coalescedLine(run: CoalescedRun, style: Style): string;
```

src/format/run-line.ts: `runLine(run: CoalescedRun): string`. The
callers that accumulate clauses check `isCoalescedRun` before printing
a run, so no caller can print an empty one.

All three are exported from src/view/element-view/index.ts.

src/format/message-run.ts (the open run of `MessageFormatter`):

```ts
export interface ClauseSlot {
  readonly kind: "clause";
  readonly clause: CoalescedClause;
}

export interface PendingCallSlot {
  readonly kind: "pendingCall";
  readonly toolCallId: string;
  readonly element: RenderableElement;
}

/** Lines that break the run, held back while an earlier call of the run
 *  waits on its result. Slots with one `blockId` print as one block. */
export interface HeldLinesSlot {
  readonly kind: "lines";
  readonly header: string | undefined;
  readonly body: string;
  readonly blockId: number;
  /** The call these lines show while its result is still to come; its
   *  result is placed after them. */
  readonly awaitedResultCallId: string | undefined;
}

export type RunSlot = ClauseSlot | PendingCallSlot | HeldLinesSlot;
```

Dependencies: `assistantEntryView.render` and `assistantBody`
(src/format/sdk-message.ts) call `assistantElements`;
`coalescedLineComponent` and `MessageFormatter` call `coalescedLine`;
`elementsBody` takes `RenderableElement[]`. The tree passes
`resultOf: () => undefined` in 4a (4b gives it the lookup), keeping its
output unchanged.

## Data flow (`MessageFormatter`)

The open run is a `RunSlot[]`; results seen so far are a map from call
id to `RenderToolResult`, which `resultOf` reads.

- **Release** (after every change to the run): print the longest prefix
  of the slots that ends at a lines slot and holds no pending call and,
  while the run holds a pending call, no held call awaiting its result
  (so that result can still be placed after it).
  Consecutive clause and pending slots print as one run line (a pending
  call gives its pending clause); consecutive lines slots with one
  `blockId` print as one block. Clause slots after the last lines slot
  stay open.
- **Assistant record**: `assistantElements(renderAssistant(...), ctx)`
  with `thinkingSeconds` from the timestamp delta. Each element at
  `policyLevel(kind)`:
  - hidden: skipped; a hidden call's result is skipped too.
  - coalesced, tool: appended as a pending slot.
  - coalesced, otherwise: rendered; a clause is appended as a clause slot,
    a decline is printed as below.
  - any other level: its lines are appended as a lines slot, one per
    element, sharing a `blockId` until a clause or pending slot
    intervenes; a call's slot awaits the call's result. An element that
    renders no lines adds nothing. The message's error line (`[error: …]`)
    is a lines slot after its elements.
- **Result record** (no user text) while the run holds a pending call;
  otherwise the record flushes the run and prints as before. Per result:
  - call pending: the result is recorded and the call renders at
    coalesced; a clause replaces the slot, a decline replaces it with two
    lines slots (the call alone at the level the view chose, then the
    result block).
  - call in a held lines slot: the result block is inserted after it.
  - otherwise: the result block is appended.
    A result block prints at its call's policy level through the call's
    view (difference 9), so a call and its result never disagree.
- **Control, or a record that prints nothing**, while the run holds a
  pending call: a control's block is appended as a lines slot.
- **Flush** (any other record, `end()`): all slots, printed as in release.

## Data flow (`format events`, `formatSdkMessage`)

Record by record, no runs across records (Anton, 2026-10-20):
consecutive coalesced elements of one record that give clauses print one
run line; a coalesced call gives its pending clause (its result is never
known when the call prints), and its result prints as a run of one, or
at collapsed on error (difference 8).
No runs across records is a compromise to revisit, not a desired
product decision: the TUI coalesces across records (Anton, 2026-10-21).

Superseded by step 4 (Anton, 2026-10-29): `format events` does not
coalesce at all; every element prints at its policy level raised to at
least one-line (4a-format-runs/step-4-structure.md).

Speaker headers, blank-line separation, the raw-text header rule and the
cursor line are unchanged; run lines are bracketed, so they never force a
header.

## Cost

- Held-back output: a pending coalesced call holds the run, and every
  line after it, until its result or a record other than a control or
  one that prints nothing; for `tail` it is latency, bounded by one tool
  batch while results arrive.
- A pending tool element renders at most twice (at its result, at flush).
- Test churn in src/format/messages.test.ts and the tail and prompt tests
  that print runs; review effort belongs there and in the error split
  (difference 5).

## Non-goals

- Tree fold rows (4b), toggles (stage 5).
- Changing what the views say: a missing detail in a run line is a view
  change for both sinks, after this stage.

# IMPLEMENTATION IDEAS

- `assistantBody` becomes a loop over `assistantElements` printing each
  element's lines; `toolTextLines` (src/format/tool-text.ts) stays the
  tool rendering → lines step, taking a rendering instead of rendering
  itself, or the element renders through it. Decide at implementation by
  what keeps `toolTextLines`' header width rule (Infinity when expanded)
  in one place.
- Thinking seconds: `previousTimestampMs` already gives the delta; pass it
  as `thinkingSeconds` (`displayThinkingSeconds` rounds).

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-20: type design and data flow approved by Anton; spec
      written.
- [x] Anton's review (2026-10-20): `format events` runs within a record
      only; `style` stays in the context (the shared code doesn't assume
      its sink).
- [x] Anton's TDC on `RenderableElement`'s name: no `…View` suffix
      (the View rule is one-directional; a bound rendering is not a
      family view); the interface's comment says why. Approved to
      implement.
- [x] Implement.
- [x] Step 1 (shared code): `RenderableElement`, `assistantElements`,
      `coalescedLine` in src/view/element-view/; the TUI's
      `coalescedLineComponent` and the assistant entry view use them;
      1051 tests pass unchanged (criteria 3, 4).
- [x] Step 2: `MessageFormatter` runs from slots (src/format/message-run.ts),
      `assistantBody` over `assistantElements`, `messageLevel` deleted,
      events per record. 2026-10-20: triaging the 10 failing
      messages.test.ts tests raised two questions; Anton decided (1) a run
      line flushed inside a record keeps its blank line, (2) lines after a
      pending coalesced call are held back, a held call's result placed
      after it (option B over arrival order). Spec gained difference 7,
      `PrintedSlot`, and the release rule. Tests renamed and rewritten to
      the differences; new tests pin 4 (thinking per block) and 6
      (pending call flushed by user text). No TDCs remain in
      messages.ts. `npm run ready` passes (1053 tests).
- [x] Critical review (2026-10-20, fresh-context sub-agent). Fixed:
      thinking time counted once per message (only the first thinking
      block carries `thinkingSeconds`, as the TUI's one clause; new test);
      `joinedResults` pruned right after the coalesced decision; a
      declined call and its result are two held slots (the raw-text
      header rule applies between them); `ASSISTANT_HEADER` above its
      orphaned comment and used throughout messages.ts; stale docs
      (`formatAssistantElements`, `push`, sdk-message.ts header); locals
      `pushRunSlot`, `contentBlock`, `heldSlot`; `elementLines`'
      `maxToolArgChars`; new tests pin difference 5 with three calls in
      one run, and difference 3 by name. Checked and correct: results out
      of order, several in one record, unknown and hidden calls, a
      decline between held slots, the `push`/whole-stream byte equality.
      Open for Anton (design, not changed):
      - controls (`queued_input`) and replayed user records flush the run,
      so a call pending across them never coalesces;
      - session files split parallel calls into one record each, so a
      collapsed or one-line call before a coalesced one is released at
      once and its result lands after the run line;
      - blank thinking gives a `Thought` clause; the TUI drops it (it
      filters before the view);
      - names: `PrintedSlot` holds unprinted lines (`HeldLinesSlot`?),
      its `toolCallId` means "result awaited", `PrintedSlot.header` is
      always the assistant header, the clause slot is unnamed
      (`ClauseSlot`), `MessageFormatter.run` also holds non-run lines,
      `printedLevel` (hidden → undefined; `!` at two callers),
      `formatAssistantElements` returns elements, not text;
      - structure: the release and placement rules as pure functions over
      `RunSlot[]` in message-run.ts (unit-testable); one shared
      element step for `pushAssistant` and `assistantBody`; the element
      helpers out of sdk-message.ts; `RenderableElement` carrying its
      call id instead of the index zip with `rendered.content`.

- [x] Step 3 (pending clauses, rendered levels): spec written
      2026-10-21; Anton's TDCs on `ViewRendering` resolved into the
      four-variant union (approved 2026-10-21); implementation approved
      2026-10-21. Done: views, TUI and format on the union;
      `printedLevel` and its TDC deleted; pending clauses; held
      header-less records; renames; view tests on the union plus a
      pending-phrase test; format tests for differences 8–9, unmerged
      pending/settled clauses, held controls, blank thinking.
- [x] Step 3 critical review (2026-10-21, fresh-context sub-agent).
      Fixed:
      - the TUI: a message whose thinking is all blank renders nothing
      above coalesced but split the run (`coalescedClauses` returned
      undefined); now `[]`.
      - at coalesced, blank thinking before visible text drew no label
      while `format` printed `[Thought]`; `updateContent` now shows
      the label.
      - new tests: the TUI's running Read (`Reading 1 file`, then `Read
        1 file`), both blank-thinking cases (each red without its fix),
      and the result of an already-flushed pending call arriving while
      another call is pending.
      - stale comments (`MessageFormatter`, tool-text.ts, the declined
      branch); the spec's Type design, Data flow and Cost brought to
      step 3; `renderingHeader` in `renderOneLine`; user-command.ts
      narrows by `in`.
- [x] Step 3 review answers (Anton, 2026-10-21):
      - only controls and records that print nothing (`stream_event`,
      `rate_limit_event`, system `init`) wait behind a pending call;
      `result` and printing system records flush it. Tests pin both,
      the result case by `push`'s return (the whole stream is equal
      either way).
      - a pending coalesced Agent call hiding its live subagent output in
      the TUI is acceptable.
      - consumers make no assumption about a view's level: attachment
      and user-turn-part views keep `ViewRendering`. Attachments now
      coalesce: `wireTextRendering` gives a clause whose phrase is the
      type, `2×type` for two (kind `{attachment, type}`), and the TUI's
      `AttachmentComponent` takes its clause from its view. Tests: the
      view's clause, a TUI run `2×total_tokens_reminder, date_change`.
- [x] Step 3 TDC round (9caf801, Anton 2026-10-21), all removed:
      - comments are independent of the spec: `MessageFormatter`'s class
      doc and `openSlots` say what they do (the class doc now states the
      narrow hold); an audit of lines added since 1dbd6b0 found no other
      spec reference.
      - an empty run can't print `[]`: `CoalescedRun` (non-empty) is
      `coalescedLine`'s and `runLine`'s parameter; accumulating callers
      check `isCoalescedRun`.
      - no field-name `in` checks on renderings: `renderingBody` and the
      tool-results view narrow on `level`; the new
      `renderingNextLevelShowsMore` serves user-command.ts.
      - `coalescedLine`'s merge names: `mergedClauses`, `merged`,
      `mergedClause`.
      - the shared tool renderings moved to tool-view/shared-renderings.ts;
      `ToolPhrases` to tool-view.ts.
      - live gate (option A): tests/sdk/harness.ts throws on import
      unless `CLAUCTL_LIVE_CLI=1`; `npm run test:sdk` sets it;
      docs/derisk/AGENTS.md and the probe run lines say so.
      check-reports.mjs computes `EXP_DIR` itself so it stays offline.
      Verified by importing the harness with and without the variable;
      no SDK test or probe was run.
- [x] Step 4 specced (Anton, 2026-10-29) in
      4a-format-runs/step-4-structure.md: the structure items reframed
      around shared run grouping (`runSegments`, with the TUI); pure
      placement dropped; `RenderableElement` a union with its call id;
      `format events` stops coalescing (supersedes difference 8 and the
      events data flow).
- [ ] Step 4 superseded by docs/specs/presentation-policy/elements-as-data.md.
- [ ] Deferred: user turns joining runs (a corner case, Anton
      2026-10-21). `itemClauses` treats a `userTurn` item as standing
      alone, and user-message.ts and user-command.ts would draw a
      coalesced part as an empty prompt; a user turn would collect its
      parts' clauses.
- [x] Open questions answered (Anton, 2026-10-21): difference 9 is
      acceptable; blank thinking is kept, not dropped; header-less
      records are held; the review's renames go into step 3; its
      structure items are step 4; losing the TUI's grey pending glyph
      (`headerPrefix`, tool-execution.ts) on a coalesced call is
      acceptable. Thinking tokens in the thinking clause's phrase go to
      the scrubbed-thinking follow-up (Anton, 2026-10-21).

## Implementation-Time Decisions

- **`toolTextLines` split**: `toolRenderingLines(toolName, rendering,
  maxChars, isError)` turns a rendering into lines (its level from
  `rendering.level` since step 3), so `format`
  prints a `RenderableElement`'s rendering without re-rendering; the
  header width rule stays in one place. `toolTextLines` renders, then
  calls it.
- **Helpers in sdk-message.ts**, shared by `assistantBody` (events) and
  `MessageFormatter`: `elementLines` (dispatches on the element's kind
  for its header type), `plainAssistantElements`, `registerToolCalls`
  (step 3 deleted `printedLevel` and moved `runLine` to run-line.ts).
- **`joinedResults`**: `resultOf` reads only results joined to a pending
  call for the coalesced decision; a declined call's result is removed
  again so the call prints alone (pending), then its result block.
- **Spec example corrected**: Grep has no phrase of its own, so its
  clause is "used Grep 1 time" (the spec said "searched for 1 pattern").
- **A result record joins the run whenever the run holds a pending
  call** (the earlier rule, every result's call pending, went with held
  lines).
- **A held call awaiting its result blocks release while a call is
  pending**: otherwise the release rule would print it before its result
  arrives and the result could not be placed after it (found by the
  Read/Bash/Read/Bash test). Once no call is pending, everything is
  released and a later result prints after the run, as before.
- **Step 3: `renderingHeader` and `renderingBody`** (view-rendering.ts):
  readers that only want a header or a body (one-line headers for tree
  rows and the permission dialog, TUI text bodies) read them through
  these instead of narrowing at each site, and
  `renderingNextLevelShowsMore` likewise for the expand hint (false at
  coalesced and expanded). All three narrow on `level`, never on a
  field name (`"body" in rendering`), so that renaming a field updates
  every reader. `withHeader` (shared-renderings.ts) replaces a header on a non-coalesced rendering,
  for the views that override the generic view's header.
- **Step 3: `renderingLines(header, body)`** takes the two fields rather
  than a `TextRendering`: every caller passes a header it chose (none
  for thinking's body, the tree's entry body) or has already handled the
  clause.
- **Step 3: `runLine` moved to src/format/run-line.ts**, so
  `toolRenderingLines` can print a clause as a run of one (its approved
  signature takes any `ToolRendering`) without importing sdk-message.ts.
- **Step 3: the tree's `elementsBody` still renders a coalesced element
  at one-line** (as before; the spec's "no shows more" describes a
  coalesced rendering, which the tree never asks for): a tree row lists
  its elements' one-line headers, and one-line's `nextLevelShowsMore`
  still counts.
- **Step 3: a declined joined result** (an error) prints the call alone
  at the level the view chose, then the result through
  `toolResultText` at the call's policy level, which declines to the
  same level: `[Read: b.ts]`, then `[Read: b.ts → error]` / `⤷ boom`.
- **Step 3: held records**: a control or a record that renders no
  blocks is held while a call is pending; it is rendered before the hold
  decision (rendering has no side effect on `formatState` for these
  records).
- **Step 3: the TUI run line updates on a result** (checked by reading):
  both result paths (`applyToolResults` from a frame and from an item's
  content) end in `rebuild()`, which recomputes every item's clauses.
- **`blockId`** keeps one record's printed lines one block (as before)
  while letting a result slot sit between two of its calls.
