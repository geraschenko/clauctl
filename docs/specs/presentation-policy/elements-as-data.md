# Presentation policy: elements as data

Status: SPEC approved 2026-10-30 for steps 1–3, which are specified in
full here; implementation in progress (WORK LOG). Steps 4 (tree) and 5 (TUI) are sketched:
each gets its own spec under
docs/specs/presentation-policy/elements-as-data/ when it starts
(write.md, "Overview and phase specs"), bound by the types and decisions
here. Supersedes stage-4-folds/4a-format-runs/step-4-structure.md, whose
surviving pieces become steps here. Precedes 4b (tree fold rows).

# SPEC

## Problem

Every presentation (the TUI, `format messages`, `format events`, the
tree and `/tree`) turns its input into the pieces a user could see,
gives each a level from the presentation policy, and renders it through
its element view. Today a piece is a closure, `RenderableElement`
(src/view/element-view/renderable-element.ts): an element view applied
to one part, with only the level left open. Hiding the part causes:

- the policy key is stored beside the closure (`kind: ElementKind`),
  since the part that decides the key is out of reach;
- the header type is erased (`ViewRendering<unknown>`), so `format`
  casts it back;
- it carries no call id, so `pushAssistant` zips elements with
  `rendered.content` by index;
- a result is injected by mutation (`joinedResults` set, render, delete
  in `placeResult`), since a closure cannot render with another result.

`RenderableElement` serves every entry view (attachment, compact
summary, tool results, user turn), not just assistant messages, so an
assistant-only union cannot replace it.

The presentations also build their pieces from different intermediates
(`RenderAssistant`, `RenderBlock`, `RenderToolResult` in
src/view/render-types.ts, and their own result text), so a piece holds
different facts in each:

- a result's content is flattened to text (images are dropped), by one
  of several copies of the flattening;
- a thinking block whose text the API redacted (signature only, or a
  `redacted_thinking` block) is dropped, hiding what the agent did;
- the thinking token count is never shown;
- an abnormal stop is a notice each presentation places its own way
  (the TUI's after-content text, `format`'s `[error: …]` for refusals
  only, the tree header's `(reason)`);
- a hook context is treated as user input: the TUI raises its call from
  coalesced, the tree never raises it.

## Success criteria

1. An element is data: `Element` (src/view/element.ts) holds every fact
   any input (SDK messages, session entries) offers about a piece.
   Element types are readonly throughout; streaming builds new values.
2. Every presentation levels elements with `elementLevel` only:
   `blockElementKind`, `userTurnPartElementKind`, entry-view's
   `toolKind` and the TUI's `shownLevel` hook rule are gone (each when
   its last caller moves: steps 3–5).
3. Every presentation renders elements through `elementView.render`
   (the TUI may still read `toolViewFor(name).hiddenWhilePending` and
   `.headerLink`). Nothing casts a rendering to `ToolRendering` or
   `TextRendering`; no code pairs elements with `rendered.content` by
   index.
4. After step 3: `joinedResults` is gone, and `format events` and
   `format messages` render elements only through `elementOutput`.
5. After step 4: `RenderableElement`, `assistantRenderableElements`
   and `AssistantElementContext` are gone.
6. After step 5: src/view/render-types.ts (`RenderBlock`,
   `RenderAssistant`, `RenderToolResult`, the pi `StopReason` mapping)
   is gone.
7. One `toolResultContentText` serves every reader of a result's content
   as text; sdk-render.ts's and src/format/api-messages.ts's copies are
   gone (step 2).
8. Output changes only as in "Behaviour changes", each pinned by a test.
9. Each SDK assumption the builders rely on is pinned by a test in
   tests/sdk/ ("Tests"), and the relying code names it.
10. `npm run ready` passes after each step.

## Behaviour changes

### Step 2 (all presentations)

Step 2 changes shared code that every presentation already calls:

- **Non-text result blocks** render as placeholders (`[image]`,
  `[document]`, …: `[<type>]` per block) where today they are dropped,
  in `format`, the tree and the TUI alike, and a result's size
  (`resultSummaryHeader`, the tree's and the TUI's) counts that text.

### Later steps

Each presentation takes these in its step (format: 3, tree: 4, TUI: 5).

- **Abnormal stop.** Given an assistant message with `stop_reason:
  "max_tokens"` split into a thinking entry and a text entry, both
  elements' headers begin with `[max_tokens]`, red and bold where the
  sink styles; text, which has no header at collapsed and expanded, gets
  a header of the mark alone. Each element rises to at least collapsed;
  a hidden one stays hidden. The TUI's after-content stop text,
  `format`'s `[error: …]` and the tree header's `(reason)` go.
- **Redacted thinking.** A thinking block with empty text (signature
  only, or a `redacted_thinking` block) shows where today it is
  dropped: one line, `Thought for N tokens (text redacted)`, at every
  level but coalesced.
- **Thinking amounts.** Headers read `Thought for 1234 tokens (5s)`,
  the seconds the block's own (its record's timestamp delta), omitted
  when they floor to 0 (claude shows a sub-second duration as `1s`); in
  `format` (step 3) a thinking element prints `[thinking] Thought for
  1234 tokens (5s)` over its body. A coalesced line reads `Thought for
  1234 tokens` (tokens only), summing each API message's count once per
  run. Without a `thinking_tokens` figure the `for N tokens` phrase is
  omitted, and the block adds 0 to a run's sum; a run summing to 0
  reads `Thought`.
- **Interrupt marker.** A user message that `interruptMarkerText`
  recognises builds an `interruptMarker` element (policy key `{ kind:
  "interrupt" }`, one-line in both presets) instead of prompt parts.
  `format` (step 3) and the tree (step 4) print it at that level. The TUI's banner is
  unchanged: it detects the marker on the frame with the same function
  and then ignores the frame's parts.
- **Thinking per block.** The TUI shows each thinking block on its own
  (step 5), as `format` and the tree do.
- **Controls** (`format messages`: model and permission-mode changes,
  queued input) take a policy level (one-line in both presets);
  queued input's text is cut at the header width
  (`DEFAULT_FORMAT_WIDTH`, 100), not `ANNOTATION_CHARS` (80): it is
  informational, the full message shows when it is dequeued (Anton,
  2026-11-02);
  compaction reads `context compacted (a → b tokens,
  auto)` everywhere.
- **A result apart from its call** (`format events`) prints like the
  tree's result row: a summary header over the result blocks, without
  the call's header.
- **A joined result declining in `format messages`** prints with its
  call once, as one element at the declined level.
- **Hook contexts.** Allow feedback raises its tool (TUI) or its
  context row (tree) to at least collapsed, from every level but hidden;
  other hooks' contexts no longer raise. A hook context renders as a
  `"hookContext"` block (grey in the TUI, never as an error result; the
  expand hint stays on the result).
- **Results of unknown calls** render in the TUI too (step 5), in
  `UNKNOWN_TOOL_CALL`'s terms.

## Type design

docs/specs/hook-events/policy-keys.md (Type design: Removed, Renamed)
replaces this section's hook types: `HookAdditionalContext` and its
element became `HookOutput` and `HookOutputElement`, and `hookContexts`
became `hookOutputs`.

### Elements (src/view/element.ts, new)

```ts
/** A `hook_additional_context` attachment's payload, its names as on
 *  the wire (`toolUseID` → `toolUseId`). `hookAdditionalContext`
 *  (src/core/session/file.ts) returns it, reading `hookEvent`. */
export interface HookAdditionalContext {
  readonly hookName: string;
  readonly hookEvent: string;
  readonly toolUseId: string;
  readonly content: readonly string[];
}

/** A tool call's result: what the agent was told, and the CLI's
 *  structured output when attributable to this result. */
export interface ToolResult {
  readonly toolUseId: string;
  /** As sent: `BetaToolResultBlockParam["content"]` (text, image,
   *  search result, document, tool reference, browser state). An absent
   *  wire `content` builds as "". */
  readonly content: NonNullable<BetaToolResultBlockParam["content"]>;
  readonly isError: boolean;
  /** The wire's `tool_use_result`; undefined unless the message has
   *  exactly one result block. */
  readonly toolUseResult: unknown;
}

/** One piece of a conversation a presentation can show, as data: every
 *  fact any input (SDK messages, session entries) offers about it. A
 *  streaming update replaces an element; nothing mutates one. */
export type Element =
  | ThinkingElement
  | AssistantTextElement
  | ToolElement
  | ToolResultElement
  | UserTurnPartElement
  | InterruptMarkerElement
  | AttachmentElement
  | HookAdditionalContextElement
  | CompactSummaryElement
  | CompactBoundaryElement
  | ControlElement
  | OtherElement;

/** Facts of the API message an element came from, the same on each of
 *  its elements (the CLI files one content block per entry, each with
 *  the message's full usage and final stop_reason). */
export interface ApiMessageFacts {
  readonly id: string;
  readonly usage: BetaUsage;
  /** Raw; null on live frames and on interrupted messages (written
   *  with partial usage). */
  readonly stopReason: string | null;
}

export interface ThinkingElement {
  readonly kind: "thinking";
  /** Empty when the API redacted the text: a thinking block with only a
   *  signature, or a `redacted_thinking` block. */
  readonly text: string;
  /** The block's own duration when known: its entry's timestamp minus
   *  the previous record's (each entry is written as its block ends), so
   *  the figures of a message's blocks add up. */
  readonly thinkingSeconds?: number;
  readonly apiMessageFacts: ApiMessageFacts;
}

export interface AssistantTextElement {
  readonly kind: "assistantText";
  readonly text: string;
  readonly apiMessageFacts: ApiMessageFacts;
}

/** A call with what it absorbed: its result (absent while pending, or
 *  when shown apart from it) and its hooks' contexts. */
export interface ToolElement {
  readonly kind: "tool";
  readonly toolCallId: string;
  /** The message that made the call; undefined when the builder never saw
   *  it (the stream never showed the call, or `format messages` prints a
   *  result apart from its call). */
  readonly apiMessageFacts: ApiMessageFacts | undefined;
  /** UNKNOWN_TOOL_CALL when the stream never showed the call. */
  readonly call: ToolCall;
  /** The agent's cwd at the call (paths abbreviate against it). */
  readonly cwd: string | undefined;
  readonly result?: ToolResult;
  readonly hookContexts: readonly HookAdditionalContext[];
}

/** A result shown apart from its call (the tree, `format events`). */
export interface ToolResultElement {
  readonly kind: "toolResult";
  readonly call: ToolCall;
  readonly cwd: string | undefined;
  /** Carries the call id (`result.toolUseId`). */
  readonly result: ToolResult;
}

export interface UserTurnPartElement {
  readonly kind: "userTurnPart";
  readonly part: UserTurnPart;
  readonly textKind: UserTextKind;
}

/** The CLI's interrupted-request marker: a user message
 *  `interruptMarkerText` recognises. */
export interface InterruptMarkerElement {
  readonly kind: "interruptMarker";
  /** The marker's text: the CLI writes more than one. */
  readonly text: string;
}

export interface AttachmentElement {
  readonly kind: "attachment";
  readonly type: string;
  readonly payload: unknown;
  readonly wireTexts: readonly string[] | undefined;
}

/** A well-formed `hook_additional_context` (a malformed one is an
 *  `AttachmentElement`). Its policy key projects from `hookAdditionalContext`'s
 *  `hookEvent` and `hookName` (see Open). */
export interface HookAdditionalContextElement {
  readonly kind: "hookAdditionalContext";
  readonly hookAdditionalContext: HookAdditionalContext;
  /** The call `hookAdditionalContext.toolUseId` names; undefined when it names none
   *  the stream showed (a non-tool event's context). */
  readonly call: ToolCall | undefined;
}

export interface CompactSummaryElement {
  readonly kind: "compactSummary";
  readonly text: string;
}

/** Its view renders the TUI's text plus the trigger: `context
 *  compacted (a → b tokens, auto)`. */
export interface CompactBoundaryElement {
  readonly kind: "compactBoundary";
  /** `manual` or `auto`, where the input says. */
  readonly trigger: string | undefined;
  readonly preTokens: unknown;
  readonly postTokens: unknown;
}

/** A session control `format messages` prints (a model or
 *  permission-mode change, queued input; not compaction). */
export interface ControlElement {
  readonly kind: "control";
  readonly control: Exclude<MessageControl, { kind: "compaction" }>;
}

export interface OtherElement {
  readonly kind: "other";
  readonly summary: string;
}
```

- `call: ToolCall` keeps `input: unknown`, and `ToolResult` keeps
  `toolUseResult: unknown`: the wire is untrusted and views read it
  defensively. `toolViewFor` stays the single type-erasure point, and
  `ToolView<A>` keeps its input type parameter. `ToolCall` itself is
  reviewed in step 2 (see Open).
- `parentToolUseId` is not element data: it routes subagent activity
  (TUI layout) and stays on the TUI's frames.
- An interrupt is a fact about the whole user message, decided in one
  place: `interruptMarkerText` (entry-predicates.ts; no `origin`, text
  starting with the marker prefix; pinned by
  tests/sdk/interrupt-marker.test.ts). The CLI records an interrupt
  only as this text. `UserTurnPart` and `userTurnPartsFromText` know
  nothing of interrupts.
- `ElementKind` gains `{ kind: "interrupt" }` and `{ kind: "control" }`,
  each with an explicit one-line rule in both presets (presets.ts). The
  hook context's key waits (see Open); until it is settled a hook
  context's key is `{ kind: "attachment", type:
  "hook_additional_context" }`, and one linked to a call takes its
  call's `tool(name)` level, as today.
- `ElementKind` stays the policy's key: rules and clause merges use it
  without any element (`--show`, `sameElementKind`). `elementLevel`
  derives it from an element.

### Results

- `toolResultContentText(content: ToolResult["content"]): string`
  (src/view/element-view/, shared): a string as is; otherwise its blocks
  in order, joined by newlines, a text block as its text and any other
  block as `[<type>]` (`[image]`, `[document]`, …). It serves every
  reader of a result's content as a string: ask-user-question.ts,
  bash.ts, read.ts, websearch.ts, agent.ts, default-tool-view.ts,
  shared-renderings.ts (`resultSummaryHeader`'s size),
  tool-results-view.ts, and src/format/api-messages.ts's `tool_result`
  block, whose output docs/specs/api-messages.md fixes and which this
  rule keeps (`[<type>]` per non-text block).
- `toolResultsOfContent` returns `ToolResult`s.
- `ToolView.render`'s result parameter becomes `result?: ToolResult`.

### Levels (src/view/element-view/element-level.ts, new)

```ts
/** The element's level: `levelOf` of its policy key (a call or result:
 *  its call's `tool(name)`; a hook output: `hook(event, output)`, or
 *  `allowFeedback` for allow feedback; a user-turn part: its `textKind`
 *  or `command`; the rest: their kind, `interrupt` and `control`
 *  included), except that a hook output of a hidden call is hidden with
 *  it. A call absorbing allow feedback rises to at least collapsed
 *  (hidden stays hidden), as does an element whose message stopped
 *  abnormally (`apiMessageFacts.stopReason`). */
export function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (elementKind: ElementKind) => Level,
): Level | "collapsed";
```

The raises apply to `levelOf`'s result: "hidden" means `levelOf` gave
hidden. A hook output never rises: allow feedback takes its own key,
expanded by default (docs/specs/hook-events/policy-keys.md). A stop reason is abnormal when it is a string other than
`end_turn`, `tool_use`, `pause_turn` and `compaction` (null is not
abnormal). Two consequences:

- In `format events`, whose `levelOf` never gives hidden, an element
  whose message stopped abnormally is always at least collapsed.
- A result printed apart from a pending call (`format messages` builds
  its `tool` element from the call registry) has `apiMessageFacts`
  undefined, so a late result never carries a stop mark.

### The element view (src/view/element-view/element-view.ts, new)

```ts
/** What a presentation decides about rendering besides the level
 *  (element-rendering.ts; element-view.ts re-exports it). */
export interface PresentationContext {
  readonly style: Style;
  /** Columns left after the sink's gutter; views wrap or cut every line
   *  to it (below 1 counts as 1). */
  readonly width: number;
  /** Render markdown with it (the TUI); undefined prints it raw. */
  readonly markdownTheme: MarkdownTheme | undefined;
  /** OSC 8 links on a call's path (the TUI on a capable terminal). */
  readonly hyperlinks: boolean;
  /** Appended to the last line when the next level shows more or the
   *  view cut (the TUI's `ctrl+o to expand`); absent elsewhere. */
  readonly expandHint?: string;
}

/** The elements whose views are not a tool's. */
export type TextElement = Exclude<Element, ToolElement | ToolResultElement>;

/** Every element's view, chosen by the element's kind (a tool's by its
 *  call's name). */
export interface ElementView {
  render(element: Element, level: ShownLevel,
    presentationContext: PresentationContext): ElementRendering;
}
export const elementView: ElementView;
```

`ToolView<A>` (tool-view.ts) is:

```ts
/** The call: at coalesced its clause; at one-line `Name(arg) →
 *  outcome`; above it the call's lines and its call detail. */
render(args: A, level: ShownLevel, context: ToolViewContext,
  result?: ToolResult): PartRendering;
/** The result's paragraphs above one-line, without a gutter. */
renderResult(args: A, result: ToolResult,
  level: Exclude<ShownLevel, "coalesced" | "one-line">,
  context: ToolViewContext): ResultPartRendering;
/** The call's argument as the permission dialog presents it, paths
 *  relative to `cwd`. */
callArg(args: A, cwd: string | undefined): string | undefined;
readonly hiddenWhilePending?: true;
```

- The presentation context holds only what the sink decides (style,
  width, markdown theme, hyperlinks, the expand hint); everything else
  (cwd, `thinkingSeconds`) is element data. The element view builds a
  `ToolViewContext extends PresentationContext {cwd, toolName}` from
  the element.
- Inside tool-view/, each view is a `ToolLayoutView` whose `render`
  returns a `ToolLayoutRendering` (a `ToolHeader` and `ToolBlock`s, each
  naming its part: `call`, `result` or `resultHang`); one wrapper builds
  the public `ToolView` from it.
  `callLines` draws the call in claude's look (`Bash(ls -la)`, `→
  outcome` at one-line, the OSC 8 link under `hyperlinks`). `ToolHeader`
  is private to tool-view/.
- A `tool` element renders through `renderTool` (tool-element-view.ts),
  the only place a call joins its result and hook outputs: the call's
  lines; each result paragraph behind `⤷` and two spaces with a 3-column
  hang (`✗`, error-styled, for an error result below expanded); then
  each hook output behind a grey `⤷`. The parts return
  `PartRendering {rendering, nextLevelShowsMore}` without the hint, and
  `renderTool` appends one hint at the end. At coalesced with allow
  feedback it declines to collapsed (unreachable through
  `elementLevel`; kept so the view is total).
- A `toolResult` element renders through `renderToolResult`: at
  one-line the call's one-line rendering with the result; above it the
  result's paragraphs, the first one's gutter left to the sink.
- `compactBoundary`, `control` and `other` get views of their own; the
  other elements use the text, user-turn-part and attachment views.
- The TUI reads `toolViewFor(call.name).hiddenWhilePending` directly: a
  TUI affordance (a dialog presents a pending call), not a rendering, so
  it stays off `ElementView`.
- Markdown renders in src/view/style/markdown.ts (`markdownLines`), the
  only importer of pi-tui's `Markdown`.

### Renderings (src/view/element-view/element-rendering.ts)

- `ElementRendering` is finished lines, wrapped or cut to the context's
  width, styled, markdown rendered, without a gutter:

  ```ts
  export type ElementRendering =
    | { readonly level: "coalesced"; readonly coalescedClause: CoalescedClause }
    | { readonly level: "one-line"; readonly lines: readonly [string] }
    | { readonly level: "collapsed" | "expanded";
        readonly lines: readonly string[] };
  ```

  A summary (a call's line, `Thought for N tokens`) is the first line.
  A view appends its own expand hint; the rendering carries no
  `nextLevelShowsMore`.
- The stop mark begins the first line. The element view starts the
  first line of an element whose message stopped abnormally (from
  `apiMessageFacts`, text and tool elements alike) with the raw reason
  in brackets, `[max_tokens]`, styled red and bold through the context's
  style; the view renders narrower by the mark, so it is never cut. A
  rendering with no summary line (text at collapsed and expanded) gets
  the mark as a line of its own. `renderTool` prefixes the mark to the
  call's first line and indents its later lines by it.
- A hook output renders as grey lines (`hookOutputLines`). Only allow
  feedback (the user's words) is never cut; any other hook's output is
  cut like a result.
- `CoalescedClause` gains `amountKey?: string`: amounts with equal keys
  count once in a merge. The element view's thinking clause sets it to
  its message id and its amount to the message's thinking token count
  (0 without one); tools leave it unset (each call counts 1). The key is
  additive: a clause without one merges as today and keeps its own
  phrase, so `coalescedLine` changes in step 2 without changing the
  closure paths' seconds clauses. Its doc names thinking's amount as
  tokens once step 5 removes the seconds clause.
- `ElementRendering`'s doc states that a rendering is at the level asked
  for, or higher when the view declines, never lower.
- `LinesLevel` (expansion-level.ts): `Exclude<ShownLevel,
  "coalesced">`, as in step-4-structure.md.

### Thinking

Step 2 renders a `thinking` element inside `elementView`, reading its
`apiMessageFacts` for tokens and seconds. Its one-line and collapsed headers
read `Thought for N tokens (Ns)`. N is the message's
`usage.output_tokens_details.thinking_tokens`, worded as the message's
figure; `(Ns)` is the element's `thinkingSeconds`, floored. Without
`thinking_tokens` the `for N tokens` phrase is omitted; without
`thinkingSeconds`, or when it floors to 0, the `(Ns)` is (a message's
later entries follow its first at once, so only its first block shows a
duration). Display never uses `output_tokens`.
At one-line it reads `(Thought for N tokens) text…`, the text on one
line cut to the width (`(Thought for Ns)` or `(Thought)` without
`thinking_tokens`). When `text` is empty it is one line at every level
but coalesced: the header and `(text redacted)`. Its coalesced clause's
phrase gives tokens only (`amountKey` above). At collapsed and expanded
the header is the rendering's first line.

The closure paths keep `thinkingView`, `TextViewContext.thinkingSeconds`
and the seconds phrase (`thinkingPhrase`, thinking-phrase.ts) until
their callers move: `format`'s `plainAssistantElements` in step 3, the
tree's assistant view (assistant-view.ts) in step 4, the TUI's
assistant-message.ts in step 5. Step 5 removes
`TextViewContext.thinkingSeconds` and the seconds phrase together with
their last reader, `hiddenThinkingLabel`.

### Building elements (src/view/element-builders.ts, new)

```ts
/** One entry's (or SDK message's) elements: thinking, text and calls (no
 *  results, no hook contexts) in block order, each with the message's
 *  facts; redacted thinking (empty text, and `redacted_thinking` blocks)
 *  is built, not dropped. */
export function assistantElements(message: BetaMessage,
  facts: { readonly cwd: string | undefined;
           readonly thinkingSeconds: number | undefined }): Element[];

/** A user message's elements: its interrupt marker alone when
 *  `interruptMarkerText` recognises one, else its parts. */
export function userMessageElements(
  userMessage: SessionEntry | SDKUserMessage,
  textKind: UserTextKind,
): (InterruptMarkerElement | UserTurnPartElement)[];
```

- The builder reads the SDK message itself (content, `usage`,
  `stop_reason`, `id`): the raw stop reason has one source, and no
  `RenderAssistant` stands between.
- Results are not built here: each presentation groups them
  (`toolResultsOfContent`).
- Step 2 renames today's closure builder (assistant-elements.ts) to
  `assistantRenderableElements`, so the new builder takes the name. Its
  callers are `format` (`plainAssistantElements`, sdk-message.ts) and
  the tree (assistant-view.ts); `format` stops using it in step 3, and
  step 4 deletes it with `RenderableElement`.

### `format` (step 3)

- src/format/element-output.ts (new): `ElementOutput` and
  `elementOutput` as in step-4-structure.md, total over `Element`:

  ```ts
  export function elementOutput(element: Element, level: LinesLevel,
    width: number): ElementOutput & { readonly kind: "lines" };
  export function elementOutput(element: Element, level: ShownLevel,
    width: number): ElementOutput;
  ```

  It renders every element through `elementView` with
  `formatContext(width)`: plain style, `format`'s width
  (the `width` option, `--width`), markdown raw, no links, no hint. A user
  command's output goes behind `⤷` through `placedUserTurnPart`.
- src/format/message-run.ts: `FormatBlock {speaker, body}` (every block
  has a `Speaker`, src/format/speaker.ts: `user` for what the user typed
  and a command's output, `assistant` otherwise; a header prints when the
  speaker changes), `holdsPendingCall`, `SlotRelease`, `releaseSlots` and `slotBlocks` as
  in step-4-structure.md; `PendingCallSlot.element` is a `ToolElement`
  (element.ts); `assistantSlots` takes the message's elements:

  ```ts
  export function assistantSlots(elements: readonly Element[],
    blockId: number, options: MessageFormatOptions): RunSlot[];
  ```

- src/format/sdk-message.ts: `eventsLevel(policy, kind): LinesLevel`
  as in step-4-structure.md.
- src/view/element-view/run-segments.ts (step 1): `RunSegment` and
  `runSegments` as in step-4-structure.md; `isCoalescedRun` moves there.
  src/tui/transcript/coalesced-line.ts: `coalescedLineComponent(run,
  hint)` as there.

## Data flow

### Every presentation

1. **Input to elements.** The builders turn SDK messages (or session
   entries' messages) into elements; the TUI's streaming partials
   (deltas) fold into the same `BetaMessage` shape first. Each
   presentation groups results and hook contexts itself (below).
2. **Level.** `elementLevel(element, levelOf)`, with the presentation's
   `levelOf`: the tree, the policy; the TUI, `transcriptLevel` (policy
   plus toggles); `format events`, the policy raised to at least
   one-line (`eventsLevel`, hidden included).
3. **Rendering.** `elementView.render(element, level, context)`, with
   one `PresentationContext` per render from the sink: the TUI's
   `ANSI_STYLE`, `width - 2`, the markdown theme, the terminal's
   hyperlinks and `ctrl+o to expand`; `format`'s plain style and width,
   no theme, links or hint; the tree's style and text column less its
   nesting indent, no theme, links or hint.

Then the presentation places the lines; it never wraps, cuts, prefixes
or styles them. It adds its gutter on the first line and indents the
rest by the gutter's width (the TUI's `▸`, `●` or `❯` band; the tree's
glyph column; none in `format messages`; `⤷`/`✗` for a standalone
result in `format events` and the tree), orders them, and merges
coalesced runs: TUI components; `format` blocks (`runSegments` over
consecutive clauses, and the release rule in `format messages`, the
only append-only presentation); tree rows.

### Grouping per presentation

- **TUI** and **`format messages`**: one `tool` element per call: the
  call with its result (absent while pending) and hook contexts.
- **Tree** and **`format events`**: separate elements: the call row is a
  `tool` element with no result, the result a `toolResult` element, a
  hook context a `hookAdditionalContext` element. The call and result
  take the call's `tool(name)` level; a hook context its own key. Events
  loses the result chunk's repeated call header.
- The tree also groups per entry: an entry view returns `EntryRendering
  {lines}`, its shown elements' lines in order. The row's text is the
  first line, the rest nests beneath; an empty rendering shows `(no
  content)`.
- The allow-feedback raise covers what each presentation groups: the
  whole tool (result included) in the TUI, only the hook context row in
  the tree. `format` never sees hook contexts (attachments are not
  message records).

### The stop mark

The mark begins the rendering's first line (Renderings), so every sink
shows it without code of its own.

Live frames carry `stop_reason: null`, so the mark appears when the
entry is written.

### `format messages` (step 3)

`MessageFormatter`'s slots as in step-4-structure.md. `pushAssistant`
builds `assistantElements` and appends `assistantSlots`; per element at
`elementLevel(element, policyLevelOf)`: hidden adds nothing; a tool at
coalesced adds a pending slot; otherwise `elementOutput(element, level,
width)` adds a clause slot or a lines slot (a tool's awaiting
its result). Then `release()` as in step-4-structure.md.

- A result (from a user record) joins its call's `tool` element as
  data: the pending slot's element becomes `{ ...element, result }`,
  whose coalesced output is a clause or, on a decline, the element's
  lines (call and result together) once, at the declined level.
- A result whose call is not pending prints as the `tool` element `{
  call (registry), result }` at the call's level: today's
  call-header-plus-result look.
- User text prints through `userMessageElements`.
- A `compaction` control builds a `CompactBoundaryElement`; every other
  control a `ControlElement`, under the policy.

### `format events` (step 3)

Each SDK message's elements (`assistantElements`;
`userMessageElements`; results as `toolResult` elements), each at
`elementLevel(element, (kind) => eventsLevel(policy, kind))`, their
lines in order through `elementOutput`; no slots, no runs. Results print
through `renderResult`.

### Steps 4–5 (sketch; their specs settle the rest)

- **Tree** (step 4): `entryElements(entry, content, toolCalls):
  Element[]` (hook contexts as `hookAdditionalContext` elements, results
  as `toolResult`); entry views keep glyph and size; `shown` filters by `elementLevel`; `elementsBody` takes
  `Element[]` and a `PresentationContext`. An entry without elements
  counts as one element of its default kind: an assistant message with
  no blocks ("(no content)"), all-redacted thinking, a results entry
  with only id-less blocks (`tool(UNKNOWN)`), a user turn without parts.
- **TUI** (step 5): `ToolExecutionComponent` holds a `ToolElement`
  (replaced on result and hook context); `AssistantMessageComponent`
  holds a message's thinking and text elements; `AttachmentComponent` an
  `AttachmentElement`; the user-turn components `UserTurnPartElement`s.
  `transcriptLevel` is the TUI's `levelOf`. Subagent nesting and pi
  structure unchanged. Step 5's spec places the TUI-only logic:
  `suppressNoResponse`; a command's later output joining its command
  (`attachOutput`, user-turn.ts); results and hook contexts of unknown
  calls (rendered with `UNKNOWN_TOOL_CALL`); OSC 133 marks
  (`hasToolCalls`).

## Decisions

- **D1, abnormal stops.** A stop reason is abnormal when it is any raw
  value but `end_turn`, `tool_use`, `pause_turn` (a routine pause in a
  long server-tool turn) and `compaction` (the server's compaction stop;
  Anton, 2026-11-02). There is no notice element and no
  policy key for it: each element built from the message carries the
  reason at the start of its header, red and bold. Every
  element of the message shows it, so placement needs no lookahead and
  no memory of message ids. `RenderAssistant`'s `aborted` (never
  produced) and the TUI's "only without tool calls" exception go.
- **D2, interrupt marker.** An `InterruptMarkerElement`, built per
  message from `interruptMarkerText` (the one interrupt detector), policy
  key `{ kind: "interrupt" }`, one-line in both presets; the TUI keeps
  its banner look.
- **D3, compaction and controls.** One compaction text, the TUI's plus
  the trigger. `format messages`' other controls are `ControlElement`s
  under the policy key `{ kind: "control" }`, one-line in both presets.
- **D4, thinking.** One element per block everywhere; the TUI stops
  joining a message's thinking. A block whose text the API redacted is
  shown, with its token count and that the text is redacted.
- **D5, a result apart from its call.** `renderResult`'s default is the
  tree's result row, which does not repeat the call; `format events`
  prints results that way.
- **D6, a joined result that declines in `format messages`.** Call and
  result print once, as one element, at the declined level.
- **D7, results of unknown calls.** Every presentation renders them in
  `UNKNOWN_TOOL_CALL`'s terms, the TUI included. The call is never
  absent from a `tool` or `toolResult` element.
- **D8, where the stop reason shows.** On each element of the message
  (D1), never once per message.
- **D9, no thinking count.** Without `thinking_tokens` the `for N
  tokens` phrase is omitted and the block adds 0 to a run's sum; the
  phrase fills in when the session entry arrives. The dedupe by
  `amountKey` holds within one run: a message whose thinking falls in
  two runs counts in each.
- **D10, non-text result blocks.** `toolResultContentText` gives placeholders
  (`[image]`, `[document]`, …), and `resultSummaryHeader`'s size counts
  that text. Size in tokens and the claude CLI's look for image and
  document results are a follow-up.
- **D11, abnormal stop promotes.** An element whose message stopped
  abnormally rises to at least collapsed in `elementLevel`, like allow
  feedback; a hidden element stays hidden.
- **Hook context levels.** Only allow feedback (`allowFeedbackOf` over
  the context's content) is user input: it raises its `tool` element and
  its `hookAdditionalContext` element to at least collapsed. Other
  hooks' contexts take their own key's level. At collapsed a hook
  context is a `"hookContext"` block, never cut only when it is allow
  feedback (`isConversation`); other contexts can be hidden, one-lined
  or cut under their key.
- **`result?` stays one optional.** Absent means pending in the TUI and
  `format messages`, and "shown apart from its result" in the tree; no
  view renders the two differently.
- **Subagent activity** stays nested under its Agent call in the TUI,
  as layout.
- From step-4-structure.md, still binding: a view renders at the level
  asked for or higher, never lower; any element may decline and break
  the run, without throwing (`elementOutput` throws only on a rendering
  below the requested level); `format events` does not coalesce; the
  release rule stays in src/format/; one `blockId` per assistant
  record; session entries in events stay identity lines.

## Tests

- SDK tests (tests/sdk/, step 2): split entries of one API message carry
  identical `usage` and the final `stop_reason`; live assistant frames
  carry a partial `usage` without `output_tokens_details` and
  `stop_reason: null`; interrupted messages are written with partial
  usage and `stop_reason: null`; some resolved entries have
  `output_tokens_details: null`.
- run-segments.test.ts and message-run.test.ts as in
  step-4-structure.md's Tests.
- An interrupt record mixes results with text, so `absorbResults`
  declines (messages.ts, the `userBody !== ""` check): the run flushes
  with the call's pending clause, then the result prints on its own.
- Each behaviour change, in the step that makes it.

## Cost

No runtime cost that matters: elements are small and built once per
message (the TUI builds one per streaming update; step 5's spec weighs
it). Review effort concentrates on `elementLevel`'s raises, the
thinking clause's `amountKey` merge, and `format messages`' joined
results (step 3).

## Non-goals

- Subagent activity's own display (docs/follow-ups/subagent-activity.md).
- Session entries in events (docs/follow-ups/events-session-entries.md).
- Tree fold rows (4b).
- The provenance of thinking text (distillation classifiers).
- A result's size in tokens, and the claude CLI's look for image and
  document results (D10's follow-up).
- Hook contexts in `format` (attachments are not message records).

## Open

- **The hook output policy key.** Settled by
  docs/specs/hook-events/policy-keys.md: `hook:<event|*>:<output|*>` and
  `allow-feedback`, every `hook_*` attachment a `HookOutputElement`.
  Steps 4–5 build on it.
- **A TUI tool's level with other hooks' outputs.** How a `tool`
  element's level combines with its non-feedback hook outputs' own
  levels (step 5). Until then the TUI draws contexts under their tool
  at the tool's level, and shows every other hook output as its own
  item.
- **A context with no call in the TUI.** Where the TUI shows a hook
  context whose `toolUseId` names no call (step 5); until then it is
  dropped.
- **`ToolCall`'s shape.** Step 2 gives `ToolCall` the scrutiny
  `ToolResult` got.

## Steps

1. `runSegments` and the TUI's `rebuild` on it (from step 4;
   independent of the rest).
2. `Element`, `ToolResult`, `elementLevel` (hook context key
   provisional), the element view dispatcher, `ToolView.renderResult`
   and its default; `ToolResult` and the shared `toolResultContentText`
   replacing `RenderToolResult`; the builders on `BetaMessage` with
   `ApiMessageFacts` on each element, redacted and `redacted_thinking`
   blocks built; thinking rendered inside `elementView` with its token
   counts, the clause's per-message token sum, and the stop mark in
   headers; `hookAdditionalContext` reading `hookEvent`; the
   `InterruptMarkerElement` and `userMessageElements`; the interrupt and
   control keys; the SDK
   tests. The closure paths keep their thinking rendering.
3. `format messages` and `format events` on elements, with the release
   extraction (`releaseSlots`, `holdsPendingCall`) and events rounding
   every level up to at least one-line, with no runs. Deletes
   `plainAssistantElements`, `assistantBody`, `elementLines`
   (`elementOutput` replaces it), sdk-message.ts's `toolResultText` and
   `formatUser`'s result loop.
4. Tree entry views on elements (own spec).
5. TUI components on elements (own spec; the largest step: streaming,
   pi lineage); render-types.ts goes with its last readers, and
   `TextViewContext.thinkingSeconds` and the seconds phrase with
   `hiddenThinkingLabel`.
6. Formatted messages on elements (own spec; Anton, 2026-11-25).
   `format messages` and the formatted messages leg of `tail` and
   `prompt` render a session's elements, and `MessageProjector`,
   `projectEntries`, `MessageRecord` and `MessageFormatter` go
   (WORK LOG, step 6).

Alongside the steps, before steps 4–5 settle hook contexts:
docs/specs/hook-events.md (phase A, the hook-event SDK suite; phase B,
the hook output policy keys).

# IMPLEMENTATION IDEAS

Decisions from the derisk with Anton (2026-10-29) and his review of the
draft type design (2026-10-30). The SPEC holds the approved type design
and data flow; this section keeps the rationale.

## Diagnosis

`RenderableElement` (src/view/element-view/renderable-element.ts) is a
closure: an element view applied to one part, with only the level left
open. Hiding the part causes every problem met in step 4's
implementation:

- it stores the policy key beside the closure (`kind: ElementKind`),
  since the part that decides the key is out of reach;
- the header type is erased (`ViewRendering<unknown>`), so `elementLines`
  casts it back;
- it carries no call id, so `pushAssistant` zips elements with
  `rendered.content` by index;
- a result is injected by mutation (`joinedResults` set, render, delete
  in `placeResult`), since a closure cannot render with another result.

Step 4's task 1 also showed that `RenderableElement` serves every entry
view (attachment, compact summary, tool results, user turn), not just
assistant messages, so an assistant-only union cannot replace it.

## The model

Every presentation (TUI, `format messages`, `format events`, the tree
and `/tree`) does the same three things:

1. **Input to elements.** It turns its input (SDK messages, session
   entries, or both) into elements: data, one per piece the user could
   see. An element holds everything any stream offers about the piece
   (Anton: "any data that we might at any point conceivably want to
   expose to the user"), not the intersection of what the SDK messages
   and session entries hold. Streaming replaces an element with a new
   value (the old text plus the delta; the call plus its result); nothing
   mutates an element.
2. **Level.** The presentation policy gives each element a level:
   `elementLevel(element, levelOf)`, where `levelOf: (kind: ElementKind)
   => ExpansionLevel` is the presentation's (tree: the policy; TUI: the
   policy plus toggles, `transcriptLevel`; events: the policy raised to
   at least one-line). `elementLevel` owns the derivations: a result
   takes its call's `tool(name)`; a hook context its own key
   (provisionally its call's `tool(name)`; see
   Open); a user-turn part its `textKind`, or `command`.
3. **Rendering.** The element's view (chosen by the element itself)
   renders it: `render(element, level, presentationContext) →
   ViewRendering`, with a rendering type per variant so that `format`
   reads `ToolHeader` without casts. The presentation context is only
   style (ANSI or plain) and width/`maxChars`. Everything else (cwd,
   `thinkingSeconds`) is element data.

Then the presentation lays the renderings out: TUI components; `format`
blocks (`runSegments` over consecutive clauses; the release rule in
`format messages`, the only append-only presentation); tree rows.

`ElementKind` stays: it is the policy's key, which rules and clause
merges use without any element (`--show`, `sameElementKind`).
`elementLevel` derives it from an element.

## Grouping differs per presentation

How a call, its result and its hook contexts group is a presentation
choice, not a context parameter:

- **TUI** and **`format messages`**: one `tool` element: the call with
  its result (absent while pending) and hook contexts. `format messages`
  prints the call when its message arrives and the result when it
  arrives, both renderings of the same element (append-only); at
  coalesced it holds the call until the result settles the clause.
- **Tree** and **`format events`**: separate elements. The call row is a
  `tool` element with no result; the result is a `toolResult` element;
  a hook context is a `hookAdditionalContext` element. The call and
  result take the call's `tool(name)` level; a hook context its own
  key (see Open). Events loses the result chunk's repeated call
  header (accepted).
- The tree also groups per entry: a row joins its elements' one-line
  headers and their bodies (entry views).

## Element decisions

The union itself is in the SPEC's Type design.

- **Tool call and input types.** `call: ToolCall` keeps `input: unknown`
  and the result keeps `toolUseResult: unknown`. The wire is untrusted
  and the views read it defensively; `toolViewFor` stays the single
  type-erasure point and `ToolView<A>` keeps its input type parameter. A
  union keyed by tool name would not narrow anyway: unknown tools (MCP,
  legacy) need `name: string`, which absorbs the literal names.
- **`result?` stays a single optional** (Anton, 2026-10-29), although
  absent means pending in the TUI and `format messages` and "shown apart
  from its result" in the tree: no view renders the two differently.
- **The call is never absent**: an unknown call is `UNKNOWN_TOOL_CALL`,
  and a result always renders in its call's terms.
- **Tool-specific result views**: `ToolView<A>` gains
  `renderResult(args: A, result, level, context): ToolRendering` for the
  `toolResult` element. Its default is the tree's result row (D5).
- **Thinking** is one element per block, each with its message's
  `ApiMessageFacts` (duration, usage); the TUI stops joining
  consecutive thinking blocks (D4).
- **Abnormal stops mark the message's elements** (Anton, 2026-10-30):
  no notice element. Every element built from an API message carries
  its `ApiMessageFacts`, raw `stop_reason` included; when the reason is
  abnormal (every raw value but `end_turn` and `tool_use`, D1), the
  element's header starts with it, red and bold (`[max_tokens] …`), as a
  sign the element may be affected. Every element of the message shows
  it, so placement needs no lookahead and no memory. Today's notices go:
  the TUI's after-content text, `format`'s `[error: …]` (refusal only)
  and the tree header's `(reason)`, all repeated per entry today, since
  the CLI files one content block per entry and each carries the final
  `stop_reason`. Today's `RenderAssistant` stop reason `aborted` is
  never produced (`toStopReason`: an abort shows as the interrupt
  marker), and the TUI's "only without tool calls" exception never
  applies; both go. Live frames carry `stop_reason: null`, so the mark
  appears when the entry is written.
- **Hook context.** Allow feedback (`allowFeedbackOf` over the
  context's content) is user input, the user's approval or rejection
  words: a `tool` element absorbing it, and a `hookAdditionalContext`
  element carrying it, take at least collapsed (hidden stays hidden), as
  much attention as an error result. Other hooks' contexts (other users'
  hooks: IDE diagnostics, AGENTS.md text) take their own key's level
  (see Open). At collapsed a hook context is drawn as its own `ViewBlock.kind` `"hookContext"` (the TUI styles
  it grey, never as an error result, and puts the expand hint on the
  result, not on it); only allow feedback is a conversation block,
  never cut. One function renders a hook context block, for
  both a `tool` element's `hookContexts` and a `hookAdditionalContext`
  element. Changes: the TUI raises any hook context, and only from
  coalesced, today (`ToolExecutionComponent.shownLevel`), so a one-line
  tool with allow feedback now shows collapsed; the tree does not raise
  at all today. The raise covers what each presentation groups: the
  whole tool (result included) in the TUI, only the hook context row in
  the tree; `format` never sees hook contexts (attachments are not
  message records).
- **Subagent activity** (the subagent's own thinking, text and calls,
  streamed with `parent_tool_use_id`; never in the main session file)
  stays nested under its Agent call in the TUI, as layout. The subagent's
  report already lands at the right point in time: a foreground call's
  result, or a background agent's task notification turn. Out of scope:
  docs/follow-ups/subagent-activity.md.

## Facts found in the derisk

- TUI components hold state while content streams in (pi lineage).
  `AssistantMessageComponent` gets deltas and joins consecutive thinking
  into one section; `ToolExecutionComponent` gets the result
  (`updateResult`), hook context (`addHookContext`) and subagent
  children. pi's rule constrains component structure, not the data the
  components hold: a component can hold an element and render it through
  its view.
- The TUI's level is `transcriptLevel(kind, policy, toggles)`
  (src/tui/transcript/transcript-levels.ts).
- Attachments (hook context included) exist only in session files: no
  SDK message carries them. `format messages` skips them (except
  `queued_command`) and `format events` prints only the entry's identity
  line (docs/follow-ups/events-session-entries.md).
- `format messages` prints a result as its call's header plus the result
  blocks (`[Read: a.ts → error]\n⤷ boom`); the tree's result row prints a
  summary header and the result blocks only.

## Type design rationale

The approved type design and data flow are the SPEC's "Type design" and
"Data flow". Their scope: the `Element` union, levels and the element
view are final and serve all five steps; steps 1–3 are designed in full;
steps 4 and 5 are sketched. Rationale not stated there:

- **Thinking counts.** N is `thinking_tokens`, never `output_tokens`
  (that is for billing). It is missing on live frames, interrupted
  messages, and resolved claude-haiku-4-5 entries on CLI 2.1.195
  (docs/derisk/compact-boundary-injection/captures/p1-fixture-pre.jsonl
  and others). The coalesced amount is the token count, not seconds
  (Anton: more informative). Each thinking header gives its message's
  figure, worded as the message's, since every block of the message
  carries it; summed tokens span API messages in a run.
- **The stop mark is part of the header** (Anton, review of the SPEC).
  A separate rendering field was considered because text at collapsed
  and expanded has no header, a header string seemed the wrong place
  for style, and the mark could overflow `maxChars`. None holds: views
  already style through the context's style, the view that writes the
  header reserves the mark's width, and a header of the mark alone is
  exactly the own-line mark every sink would otherwise special-case.
  The rise to collapsed (D11) keeps a run from swallowing the mark and
  shows the affected content.
- **`elementLevel`** replaces `blockElementKind`,
  `userTurnPartElementKind`, entry-view's `toolKind`, and the TUI's
  `shownLevel` hook rule.
- **SDK-test evidence** for the usage and stop-reason shapes: live
  frames in docs/derisk/queued-batches/captures/session.jsonl and
  docs/derisk/uuid-stamping/captures/events.jsonl; interrupted messages
  in
  docs/derisk/echoed-message-placement/captures/e_now2_stream-session.jsonl
  and x_now_notool-session.jsonl; `output_tokens_details: null` in the
  haiku captures above.
- **render-types.ts** (agreed): elements replace `RenderBlock`,
  `RenderAssistant` and the pi `StopReason` mapping; no registered port
  consumes them (scripts/update-ports.sh `PORTS`). `ToolResult` takes
  the wire's word and keeps the block's content as sent instead of
  flattening it to text (images were dropped).

## Decisions record (Anton, 2026-10-30)

D1–D11 as rules are in the SPEC's Decisions. History: D1 first had a
notice element with a policy key; revised in the review of round 5 to
a mark on each element, then moved from a rendering field into the
header in the SPEC's review. D8 first placed the reason once per
message; superseded by D1's revision (today every presentation repeats
its notice per entry, since each entry of a split message carries the
final `stop_reason`; rare enough that nobody noticed). D4: a redacted
block followed by one with text is common, and hiding it hides what the
agent is doing (Anton). D10: a `scripts/tui-parity` scenario would
capture how the claude CLI shows image and document results.

## Open (Anton's review questions, 2026-10-30)

- **Hook contexts from any hook** (agreed in direction). Today's code
  assumes a hook context is a PostToolUse/PostToolUseFailure context
  for a call, and the "rise to at least collapsed" rule assumes it is
  user input. Only clauctl's allow feedback (`allowFeedbackOf`) is user
  input; other users' hooks add IDE diagnostics, AGENTS.md text and the
  like, and non-tool events (SessionStart, UserPromptSubmit) may add
  context with no call. Agreed: the attachment's type and field names;
  a well-formed one is its own element variant (malformed: a plain
  attachment), whose policy key projects from `hookAdditionalContext.hookEvent` and
  `hookAdditionalContext.hookName`; linked to a call only when `toolUseId` names one;
  the raise for allow feedback only. The SPEC's Open lists what waits.

## Step 4 derisk (Anton, 2026-11-06)

Step 4 splits: 4a reshapes renderings, 4b moves the tree onto elements.
Each gets a spec under elements-as-data/; 4a has a usage sketch.

**4a: renderings without headers.**

- `ViewRendering` loses `header` and its type parameter. A tool view
  renders finished text: `ToolHeader` becomes the tool views' internal
  input to `oneLineHeader`, and the view cuts to
  `PresentationContext.maxChars`. The header link joins `style` and
  `maxChars` as a context field. The shape:
  `coalesced {coalescedClause} | one-line {line, nextLevelShowsMore} |
  collapsed {blocks, nextLevelShowsMore} | expanded {blocks}`.
  Summaries ("Thought for N tokens", a call's line) are first blocks;
  the stop mark prefixes the first line.
- Calls and results: every presentation renders a call and a result
  apart; the TUI and `format messages` place the result right after its
  call. `ToolView` keeps `render` and `renderResult`, and `renderTool`
  (tool-element-view.ts) joins them, so no view can break the rule:
  - at coalesced and one-line, `render(input, level, ctx, result)` (the
    outcome on the call's line: `[Edit a.ts → +3 -1]`, AskUserQuestion's
    answers);
  - above one-line, `render` without the result, then `renderResult`'s
    blocks.

  A result has no header. `renderResult`'s default at one-line is today's
  tree result row (the call view's one-line with the result), which
  supersedes D5 (Anton: results sit right after their calls in the
  tree, `format entries` and `format events`).
- Views leave empty output empty. The sinks decide: the tree row shows
  `(no content)`, the TUI shows nothing.
- Why the header field went: the only sink that needed it apart was the
  tree, joining elements' headers into one row. Counted in
  ~/.claude/projects (1193 files): 111 of 521,599 assistant entries have
  more than one block, 101 of them from CLI 2.1.126 (one has 3
  tool_use). User turns often have several parts (a local command's
  caveat, `<bash-input>`, `<bash-stdout>`).
- Accepted changes: (a) a collapsed tree result row's text is the
  output's first line, not `[Read: ok]` / `12 lines`; (b) a row with
  several elements no longer joins them: the first element's line is the
  row, and the rest nest beneath.

Superseded by the sketch (elements-as-data/step-4a.sketch.ts): first
blocks, `maxChars` and `nextLevelShowsMore` above; a rendering is
finished lines.

**4a reader survey (2026-11-06).** Where each sink's layout lives today,
so the spec can say where it moves:

- tool-execution.ts (TUI) owns the call look: `▸ Name(arg)` wrapped to
  2 lines (`wrapHeaderArg`, `…)`), the description header with the arg
  line beneath, the OSC 8 link (`headerLink`, `getCapabilities()`), the
  glyph's colour from the result state, `resultBlockLines` (`⤷`, the
  5-column hang, error style collapsed, truncate collapsed except
  conversation), hook contexts as grey ⤷ blocks (strings from
  transcript.ts via `hookContextDisplayText`, not `HookOutput`s), and
  the expand hint (`withExpandHint`, on `nextLevelShowsMore` or a cut).
  It reads `ToolHeader.name/description/arg`, not `stopMark`/`outcome`.
- assistant-message.ts renders text and thinking blocks with pi-tui's
  `Markdown` (theme `getMarkdownTheme()`, thinking grey italic), pad 2,
  and draws the `●` gutter itself (`withClaudeLayout`); its thinking
  label and stop notices are its own (step 5).
- user-message.ts / user-command.ts: the `❯` band, inline markdown
  styling (`styleInlineMarkdown`), `resultBlockLines` for command output,
  the hint on `renderingNextLevelShowsMore`. attachment.ts: grey lines
  indented 2.
- permission-views.ts reads `renderingHeader(…one-line…)?.arg`.
- compact-summary.ts and question-prompt.ts use `Markdown` without views.
- format: `toolRenderingLines` (tool-text.ts) brackets via
  `oneLineHeader` and nests with `blockLines` (`⤷`, 2-space indent),
  cutting collapsed non-conversation lines; element-output.ts cuts text
  headers. The tree: entry views join headers (`elementsBody`,
  `joinedHeader`), `rowMessage` wraps body lines (`wrapTextWithAnsi`).
- `getMarkdownTheme()` (tui/theme.ts) depends only on pi-tui's types and
  a fixed palette, so it can move to src/view/style. src/view already
  imports pi-tui (`visibleWidth`, `wrapTextWithAnsi`); no rule mentions
  pi-tui.
- The parity captures (scripts/tui-parity/out/_.clauctl._) recapture for
  free, so "TUI output unchanged" is checkable.

**4b: the tree on elements.**

- The row's text is the first line of the entry's rendering; the rest
  nests beneath. `EntryView<C>` keeps only `glyph(content)` and
  `size(entry, content)`; the generic code in shown-entry.ts does the
  rest.
- `EntryContent`'s assistant variant carries the narrowed `BetaMessage`
  in place of `RenderAssistant`, `thinkingOnly` and
  `abnormalStopReason`. The TUI's `entryContent` callers call
  `renderAssistant` until step 5, which deletes it. (Superseded by
  step-4b.md: the tree and `format entries` read no EntryContent; step
  5 deletes EntryContent.)
- `entryElements(entry, content, callOf, …)` in element-builders.ts
  builds the entry's elements, and the predecessor's timestamp is one of
  its inputs. Thinking seconds are an input fact: a record's timestamp
  minus its predecessor's (in session entries, the parent). Whoever
  walks the entries supplies it.
- An entry with no elements gets an empty element of its default kind:
  an `AssistantTextElement` with empty text, or a `ToolResultElement`
  with `UNKNOWN_TOOL_CALL` (id-less blocks).
- `ShownEntry { entry, glyph, size, elements }`, holding the shown
  elements, and `elementsBody(elements, levelOf, presentationContext)`.
  Deleted: `RenderableElement`, `assistantRenderableElements`,
  `toolKind`, `blockElementKind`. `elementKind` stops being exported.
- Supersedes the "Steps 4–5" sketch in Data flow, whose hook-context
  wording phase B already superseded (policy-keys.md).

## Step 6 derisk (Anton, 2026-11-29)

Supersedes the WORK LOG's step 6 "Source" bullet and open question.
Usage sketch: elements-as-data/step-6.sketch.ts (with its friction list).

Revised 2026-11-30 after Anton's review of the first sketch (ed3cf2f).

- **Renamed: `format transcript`**, `tail`/`prompt --type transcript`
  (was `messages`). The output is a plain-text TUI transcript; it no
  longer formats SDK messages. `MessageFormatter` → `TranscriptFormatter`.
- **Source: resolved nodes.** Live, the transcript renders every resolved
  node, entries and the nodes no entry records (an SDK `result`, the
  daemon's stamped events) alike; a replay shows only what the file
  records (accepted). The formatter takes `ResolvedNode`s, not
  AgentEvents: a file replay is each entry resolving at once in file
  order; live (and over events JSONL), the resolution buffers turn
  AgentEvents into resolved nodes. So `tail --type events --json |
  format transcript` matches live `tail` from the attach on, and
  `format transcript` reads entries JSONL and events JSONL.
- **A resolved node** is a final position of a session's transcript, a
  sum type over the two phases (Anton, 2026-11-30): `history { entry }`
  for an entry of the history or a replayed file (no `sessionEntry`
  event exists for it: its `leaf`, `lastAssistant`, `expectsSdkMessage`
  are daemon-computed), and `subscription { id, events, state }` for a node the
  merge resolved, with every event observed under it (an event belongs
  to its identity node, `eventUuid`; at most one per stream, so twins
  arrive together and the query twin is kept; `state` is the resolving
  step's, which history entries never need). A node pending in the
  seed has no events: the merge keeps ids, not payloads. The merge
  holds only ids and streams, which is why the buffer exists beside it.
- **The resolution buffer** (core), designed from what its users bring
  and expect back: `new ResolutionBuffer(seed, history, onResolvedNode,
  onInvalid)` reports the history's entries from the constructor, then
  each `observe(event, state)` reports the nodes its step resolved, so
  nothing live can precede the history. `OnResolvedNode(sessionId,
  resolvedNode)`; the caller filters on the query session
  (`isQuerySessionNode`: a history entry by the state at the cut).
  `pendingEvents(sessionId)` serves the TUI, which renders query frames
  before they resolve and redraws the unresolved tail on a rebuild
  (kept, Anton). Events that arrive while the history is in flight wait in
  `HeldLiveEvents` (moved from src/tui to core; `subscribeWithHistory`
  for `tail`). One merge per session inside. `subscriptionEntry(node)` is
  the shared twins rule; renderers switch on the variant first. The TUI's `SessionModels`/`SessionModel`
  shrink to the trees.
- **Twins render once, from the entry.** A history node, or a
  subscription node whose `subscriptionEntry` exists, renders
  `entryElements(entry)`; a subscription node without one renders
  `subscriptionNodeElements` (the TUI's banners as `NoticeElement`s; most event nodes render
  nothing: stream events, init, controls, queue events, shutdown,
  subagent frames). Twins the merge can't pair (a `controlApplied` and
  the `permission-mode` entry it causes, each stamped and excluded from
  the other stream) follow the same rule: the entry renders,
  `controlApplied` renders nothing.
- **Uuid-less entries enter the merge**: the hub stamps a `sessionEntry`
  whose entry has no uuid (`eventNodes`), on `session` only, so it
  resolves right behind its predecessors. No file-order queue and no
  flush. Only snapshot and file entries lack a stamp (they resolve in
  file order anyway).
- **Element unions split.** `entryElements` returns `EntryElement`; the
  tree and entry rows take only that. `Element = EntryElement |
  NoticeElement`; `NoticeElement` is a union of variants
  (`kind: "notice"`, discriminated by `notice`), not a wrapper.
- **The live leg follows the query session**, as the TUI does; uuids
  already printed stay deduplicated across a rollover; `contextChanged`
  prints nothing (append-only).
- **Hold each tool until it settles** (option A). A tool is settled once
  its result has arrived and an entry follows that is neither a result
  nor a hook output of an unsettled tool (the batch closes): PreToolUse
  output is written before its result, PostToolUse output after it
  (tests/sdk/hook-events/README.md, "The hook model"), and parallel
  calls' hook chains interleave. It then prints once with its result and
  hook outputs, as in the TUI; the repeated call header goes. `end()`
  prints unsettled tools as pending. Cost: a slow call, or one awaiting
  a permission ask, shows only once the batch closes.
- **Results and hook outputs without an unsettled call** print as the
  elements `entryElements` gives (`toolResult`, the tree's result row;
  `hookOutput` at its own level).
- **Controls from entries, not from a fold.** A file replay has no
  seed state and its entries lack the daemon-computed fields, so
  entries can't be folded through `nextAgentState`; and the fold's
  `model`/`permissionMode` predict the next query rather than record
  the transcript. The session file records no model change, only each
  assistant entry's model, and writes a `permission-mode` entry at every
  turn start, changed or not (session 01f093c3, native CLI, sonnet →
  opus; to be pinned by an SDK test). So the transcript formatter keeps
  the last model and permission mode as rendering state and builds a
  `modelChanged` or `permissionModeChanged` notice when one changes; the
  `permission-mode` entry itself stays `other`. `ControlElement`,
  `MessageControl`, `ControlFacts` go. Queued input is
  dropped from the transcript (the TUI shows it outside it; the text
  prints when dequeued).
- **Banners become `NoticeElement`s.** The TUI's transcript notices
  (`compacting…`, a permission resolution, a tracker anomaly, `turn
  failed`, system banners) become `Notice` variants with policy keys,
  rendered by `ElementComponent` in the TUI and printed by `format`.
  `Notice` is element data, not the event: it carries the asked call,
  and `turnFailed` comes from an SDK `result`. State-only events
  (`userMessageQueued`, `controlApplied`, `querySessionChanged`,
  `contextChanged`, `permissionRequested`, `shutdown`) build no
  elements.
- **Subagent activity is never printed by `format`** (Anton: even the
  TUI doesn't show it properly; docs/follow-ups/subagent-activity.md
  revisits it). Nesting under the Agent call is infeasible: activity
  arrives long after the call, and holding the call would stop the
  stream.
- **`--json` picks the type.** `prompt`/`tail` default `--type` to
  `transcript`, or `entries` under `--json`; `--json --type transcript`
  is a usage error (`tailType` returns it; the command throws).
  Dormant output equals `--type entries --json | format transcript`;
  live output equals `--type events --json | format transcript`.
  `FormatInput`'s `messages` variant, `MessageRecord` and
  `ControlRecord` go.
- **Thinking seconds**: `entryThinkingSeconds` (the parent rule the TUI
  and the tree use). **Spacing**: as the WORK LOG's step 6 item.
  **Bookkeeping** (`other`, attachments) prints only where the policy
  shows it.
- **Phases** (approved, Anton 2026-11-30): (1) the resolution buffer in
  core, the TUI's `SessionModels` on it, banners as notices (no
  visible TUI change but the banner look); (2) the transcript formatter
  on resolved nodes, the rename and the `--json` rule.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-29: step 4's task 1 stopped (`RenderableElement` serves
      every entry view); derisked the elements-as-data model with Anton;
      task 1's edits stashed by Anton.
- [x] 2026-10-30: draft type design and data flow written; reviewed
      over seven rounds with one reviewer (sub-agent a946e4d247c6eebe8);
      Anton's decisions D1–D10 recorded (D1 revised: the stop reason is
      a `stopMark` on the message's elements' renderings; D8 superseded).
- [x] 2026-10-30: Anton approved the type design and data flow (D11:
      abnormal stop promotes to at least collapsed).
- [x] Write the SPEC from the draft (the draft becomes the SPEC's type
      design and data flow; IMPLEMENTATION IDEAS keeps the rationale),
      with a step-by-step WORK LOG per step 1–5; critique; Anton's
      approval; then implement step 1.
  - [x] 2026-10-30: SPEC written.
  - [x] 2026-10-30: critique (reviewer a946e4d247c6eebe8): thinking
        stays on the closure paths until each presentation moves; step 2
        output changes listed; `toolResultContentText`; step 3's
        deletions named. Anton's review: the interrupt is a
        message-level `InterruptMarkerElement` from `interruptMarkerText`
        (one detector); the stop mark is part of the header; only allow
        feedback is never cut.
  - [x] 2026-10-30: Anton approved the SPEC for steps 1–3; steps 4
        and 5 get their own detailed specs.
- [x] 2026-10-30: follow-ups written: docs/specs/hook-events.md (was docs/follow-ups/hook-event-sdk-tests.md)
      and docs/follow-ups/image-document-results.md.
- [x] Step 1: `runSegments` (2026-10-30).
  - [x] Task 1.1: run-segments.ts (`RunSegment`, `runSegments`,
        `isCoalescedRun` moved); index.ts exports. `isCoalescedRun`
        stays exported until step 3: `format`'s two accumulators
        (`printSlots`, `assistantBody`) still call it; step 3 unexports
        it when they go.
  - [x] Task 1.2: the TUI's `rebuild` and `coalescedLineComponent`
        (takes a `CoalescedRun`, returns a `Component`) on it.
  - [x] Task 1.3: run-segments.test.ts; coalesced-line.test.ts's "no
        clauses" case moved there ("no empty run"); `npm run ready`.
- [x] Step 2: elements, levels, the element view.
  - [x] Task 2.1: SDK tests: split-entry, live-frame and interrupted
        usage and stop reasons; `output_tokens_details: null`. Written:
        tests/sdk/api-message-facts.test.ts, named by element.ts,
        abnormal-stop.ts and thinking-element-view.ts. Deviation: the
        `output_tokens_details: null` evidence is live frames (and
        `<synthetic>` messages), not resolved entries; the test pins that
        resolved haiku entries carry `thinking_tokens`, and live frames and
        interrupted entries carry none (absent or null alike: the test
        checks only that no usable figure is there, which is what the
        thinking header needs; `<synthetic>` messages are excluded). `npm run test:sdk` passes (100
        tests, amend-allow.test.ts's `content` change included).
  - [x] Task 2.2: `ToolResult` and `toolResultContentText`, replacing
        `RenderToolResult` in every reader (`ToolView.render`,
        `toolResultsOfContent`); sdk-render.ts's copy deleted,
        src/format/api-messages.ts on the shared one (its output
        unchanged). Tests of the step 2 behaviour changes (placeholders,
        sizes: shown-entry.test.ts). Deviations: `toolResultsOfContent`
        moved to src/view/tool-results-of-content.ts (with
        `toolResultContent`, the wire narrowing api-messages.ts shares),
        since element.ts imports `UserTurnPart` from sdk-render.ts and
        dependency-cruiser counts type-only cycles.
        `ToolCall` reviewed: `{ name: string; input: unknown }` stays
        (proposal for Anton; see the type design's first bullet).
  - [x] Task 2.3: element.ts (`Element`, `ApiMessageFacts`,
        `HookAdditionalContext`); `hookAdditionalContext` reading
        `hookEvent`; `InterruptMarkerElement`; `ElementKind`'s
        `interrupt` and `control` with their preset rules.
    - [x] element.ts, the whole union. `HookAdditionalContext` lives in
          src/core/session/file.ts beside its reader (core does not
          import view); `hookAdditionalContext` returns it, reading
          `hookEvent` (now required: a payload without it is malformed).
          tests/sdk/amend-allow.test.ts adjusted to `content`: run
          `npm run test:sdk` with task 2.1.
    - [x] `ElementKind`'s `interrupt` and `control`: `--show` strings
          `interrupt`, `control`; one-line in both presets.
  - [x] Task 2.4: `elementLevel` (element-level.ts), with
        `abnormalStopReason` (abnormal-stop.ts) and `isAllowFeedback`,
        `hookContextText` (hook-output-block.ts) shared with the view;
        element-level.test.ts.
  - [x] Task 2.5: `"hookContext"` block kind, `amountKey` in
        `coalescedLine` (test in coalesced-line.test.ts),
        `ViewRendering`'s never-lower rule and `TextRendering`'s header
        doc. The compactBoundary, control and other views are one label
        view (label-view.ts, `renderLabel`: the label is the header at
        every level; coalesced declines to one-line), with tests.
        `formatTokens` moved from src/tui/components/footer.ts to
        src/view/style/format-tokens.ts (the view needs it). Step 3 note:
        queued input's label is scanned to `maxChars`, not
        `ANNOTATION_CHARS` (pin in task 3.4).
  - [x] Task 2.6 (`npm run ready` passes): element-view.ts
        (`elementView`, `PresentationContext`, `TextElement`; tool,
        result (`renderResult` default), text, label, hook context
        dispatch; the stop mark on thinking and assistant text);
        thinking-element-view.ts (`renderThinking`: token and seconds
        header at one-line and above, `(text redacted)`, the token clause
        with `amountKey`); hook-output-block.ts `hookContextBlock`;
        `ToolView.renderResult?`. Tests: element-view.test.ts (thinking
        headers, redacted text, the token sum per message, the stop mark
        on text, hook context blocks and the allow-feedback decline, the
        result default).
        **Decided (Anton): `ToolHeader.stopMark?: string`; SPEC
        amended.** Done: the field; `renderTool` sets it at one-line and
        above; `oneLineHeader` (format's and the tree's tool line) prints
        it first and reserves its width; test in element-view.test.ts.
        The TUI's tool header prints it in step 5 (its tools are not
        elements before then). Task 2.6 complete.
        Was blocked: the stop mark on a tool element. `ToolHeader`
        is `{ name?, description?, arg?, outcome? }`, with no slot for a
        prefix; the SPEC says "the mark needs no field and no sink code",
        which holds only for text headers. Options: prefix `name`
        (`[[max_tokens] Read: a.ts]` in format), or a `ToolHeader` field
        (`stopMark?`, sinks print it first). Tools carry no mark until
        decided.
        Original task text: `elementView` (the stop mark in headers), with thinking rendered inside it from
        `apiMessageFacts` (token and seconds headers, `(text redacted)`
        body, the token clause); `ToolView.renderResult` and its
        default; the shared hook-context block function.
  - [x] Task 2.7: the builders on `BetaMessage`; the closure builder
        renamed `assistantRenderableElements` at both its callers
        (`plainAssistantElements` in sdk-message.ts, the tree's
        assistant-view.ts); `userMessageElements`. Deviations: the file
        renamed to assistant-renderable-elements.ts with its context type
        (`AssistantRenderableElementContext`); `assistantElements` returns
        `(ThinkingElement | AssistantTextElement | ToolElement)[]` and
        `userMessageElements` reads content through entry-content.ts's
        `userContent`, now exported and taking either input.
  - [x] Task 2.8: unit tests (`elementLevel`, element view, builders in
        element-builders.test.ts, thinking amounts); `npm run ready`.
- [x] Review of steps 1-2 (2026-10-31; reviewer, then Anton's TDCs).
  - [x] src/view split into barrelled `element/` (data model, builders,
        SDK and entry conversions), `style/`, `tree/`;
        view-block-lines.ts into `element-view/` (`style/` would cycle
        with `element-view/`); the `view-barrels` rule in
        .dependency-cruiser.cjs; src/view/AGENTS.md's layout.
  - [x] Renames: `apiMessageFacts` (was `apiMessage`) everywhere;
        `HookAdditionalContextElement.hookAdditionalContext`;
        `presentationContext` in element-view.ts; `controlRecord(entry,
        messageControl)` in messages.ts; locals.
  - [x] `renderResult`'s default is the tree's result row as specified
        (`resultSummaryHeader` over the result blocks); it kept the
        call's header before.
  - [x] The interrupt marker renders through `renderLabel` (one label
        view, not a copy).
  - [x] `assistantElements`'s switch checks exhaustiveness (`never`)
        before its runtime fallback.
  - [x] Barrels export their directory's public interface whether or
        not another directory imports it yet (Anton: a barrel is treated
        like a type): `element/` exports every element variant and the
        builders; `tree/` its dag-lines API.
  - [x] Recursively readonly element data (type-fest's `ReadonlyDeep`; Tensions).
  - [x] file.ts's malformed `hook_additional_context`: a TODO for a
        Result carrying the failure, with the later move from throws to
        neverthrow (Anton).
- [x] Second review of steps 1-2 (Anton, 2026-11-01).
  - [x] `no-duplicate-imports` in eslint.config.js (a separate
        `import type` allowed); the repo's duplicates merged.
  - [x] "Redacted", not "withheld", for thinking without text: the
        API's term for both `redacted_thinking` and a signature-only
        block (`thinking.display: "omitted"`); the body reads
        `(text redacted)`.
  - [x] element-view.ts keeps the interface and the dispatch; each
        element kind's view has its own file (`<kind>-element-view.ts`:
        tool, hook context, compact boundary, control, interrupt marker,
        other); the stop mark joins `abnormalStopReason` in
        abnormal-stop.ts.
  - [x] label-view.ts dissolved: its elements share only a rendering
        shape, not a meaning, and each view spells out its levels (a
        reader of a `render` expects the level handling there; Anton).
        Its tests moved to element-view.test.ts, through
        `elementView.render`.
  - [x] `DeepReadonly` replaced by type-fest's `ReadonlyDeep` (a dev
        dependency: type-only imports are erased).
- [x] Before step 3 (Anton, 2026-11-02): `pause_turn` and `compaction`
      are normal stops (abnormal-stop.ts, element-level.test.ts);
      `thinkingSeconds` moved from `ApiMessageFacts` to `ThinkingElement`
      (the record's own delta), its `(Ns)` omitted when it floors to 0
      (element-view.test.ts); queued input's cut at the header width
      accepted (Behaviour changes; pinned in task 3.4). Today's `format`
      prints `[error: …]` only for `refusal`; `max_tokens` and
      `model_context_window_exceeded` first show in step 3.
- [x] Step 3: `format` on elements (2026-11-02; reviewer 2c783f5a, then Anton).
  - [x] Task 3.1: `HeaderedLevel`, the `ViewRendering` rule;
        `elementOutput`. Unexport `isCoalescedRun` once `printSlots` and
        `assistantBody` stop calling it (moves to 3.2/3.3). Done:
        `HeaderedLevel` in expansion-level.ts (exported from the barrel);
        the rule was already in view-rendering.ts's doc;
        src/format/element-output.ts over `Element` (a tool's `isError`
        from its result), with element-output.test.ts.
  - [x] Task 3.2: message-run.ts (`releaseSlots`, `slotBlocks`,
        `holdsPendingCall`, `assistantSlots`, `messagesLevel`);
        `MessageFormatter` on elements: joined results as data,
        `joinedResults` gone; unjoined results as `tool` elements
        (`apiMessageFacts` undefined: the registry keeps only the call);
        user text via `userMessageElements`; controls as elements;
        `[error: …]` gone. message-run.test.ts; the interrupt-record
        test. Deviations: `plainAssistantElements` and `elementLines`
        stay until 3.3, since `assistantBody` (`format events`) still
        uses them; the control view cut `[queued: …]` with its closing
        bracket and no `…` (`oneLinePrefix` leaves the ellipsis to the
        sink), now cut inside the brackets with `truncateText`.
        Thinking tests are on tokens (coalesced lines carry no seconds).
  - [x] `format` never cut a one-line view's header (text, user part,
        other, interrupt marker): up to maxChars + 1 characters without
        `…`, predating step 3. `elementOutput` now cuts it with
        `truncateText`, as the tree's `element-bodies.ts` does (Anton,
        2026-11-02); `oneLinePrefix`'s doc comment (in pictl) says it is
        not finished output.
  - [x] Task 3.3: `format events` on elements: `eventsLevel` (hidden
        and coalesced → one-line), results as `toolResult` elements (the
        result row: `[Read: ok]`, `[Read → error: boom]`), no runs;
        `elementLevel` is generic in its level type, since it only
        raises, so events keep `HeaderedLevel`. The events sentence of
        the `--show` help lives in commands/show-flag.ts (all its users
        print events). Deleted `assistantBody`, `plainAssistantElements`,
        `elementLines`, `userBody`, `toolResultText`; `isCoalescedRun`
        unexported.
  - [x] Task 3.4: tests: the stop mark (text's mark alone, a coalesced
        call rising), `pause_turn` unmarked, redacted thinking, the
        queued width (100), the interrupt record, events' one-line
        hidden element; `npm run ready` green.
  - [x] Reviewer 2c783f5a on the step 3 diff (approved): a joined call's decline
        took a fresh blockId, splitting declined calls of one message
        into blocks (fixed: it keeps the pending slot's; test added);
        the `slotBlocks` decline test added; renames. The SPEC's
        `ToolElement.apiMessageFacts` comment now names results printed
        apart from their calls (Anton, 2026-11-02).
- [x] Hook events (alongside; before steps 4–5 settle hook contexts):
      docs/specs/hook-events.md. Done 2026-11-05.
  - [x] Phase A, SDK tests of every hook event (payload shape,
        `toolUseID`, when each fires):
        docs/specs/hook-events/sdk-suite.md (approved 2026-11-04).
  - [x] Phase B, hook output elements and policy keys:
        docs/specs/hook-events/policy-keys.md (committed 2026-11-05).
        This SPEC's Type design points to it rather than being rewritten
        (Anton): its hook-context wording is superseded there.
- [x] Step 4a: renderings without headers (IMPLEMENTATION IDEAS, "Step
      4 derisk"). Implemented 2026-11-08; open items in step-4a.md
      Tensions (format messages header rule, the tree's thinking row).
  - [x] Usage sketch elements-as-data/step-4a.sketch.ts with a friction
        list; type design approval. Drafted 2026-11-06; rewritten after
        Anton's TDCs (ebd61931): a rendering is finished lines; one call
        look everywhere; the view wraps, cuts, styles, renders markdown
        (src/view the only markdown renderer; import rules change) and
        appends the expand hint; `ViewBlock`, `nextLevelShowsMore`,
        `maxChars` (now `width`) go. Awaiting Anton's review.
        Approved 2026-11-07 with the gutter (F10–F12), `callArg`,
        `markdownTheme` and the TUI tool component on `ToolElement`.
  - [x] Write the spec (elements-as-data/step-4a.md); implement it.
        Written and critiqued 2026-11-07; its Open questions resolved
        with Anton 2026-11-08 (the hint across a join: `PartRendering`;
        a one-line description call; the prompt's styling). Ready to
        implement.
- [x] Step 4b: the tree on elements.
  - [x] Write the spec (elements-as-data/step-4b.md); approved
        2026-11-15.
  - [x] Settle in 4b's spec (Anton, 2026-11-08, review of step-4a.md):
        the tree's size indicator. Settled (step-4b.md, Q3): the size
        stays data the sink places (`EntryRow.size`).
  - [x] Implement it (2026-11-15): `RenderableElement`,
        `assistantRenderableElements` and the entry views gone; the tree
        and `format entries` render `entryRow`s. Reviewed with Anton
        2026-11-15 (step-4b.md WORK LOG, Tensions).
- [x] Step 5: TUI components on elements.
  - [x] Write step 5's spec (elements-as-data/); derisk, approval.
        Split into 5a and 5b (Anton, 2026-11-15); overview
        elements-as-data/step-5.md holds the decisions so far and a
        defect 5b fixes (`entryElements` drops a user turn's results).
  - [x] Implement it (5a and 5b, done 2026-11-26): render-types.ts gone, and EntryContent with it:
        the TUI routes on elements (`entryElements`), so an entry's only
        parsed form is its elements (Anton, 2026-11-15, step 4b's
        review: as clean an architecture as possible at the end).
  - [x] The TUI hands `ThinkingElement.thinkingSeconds` the per-record
        figure (today it computes its own: transcript.ts
        `setThinkingSeconds`); `displayThinkingSeconds`' 1s minimum goes
        with its last reader, so a duration flooring to 0 shows nowhere.
        Done in 5a (`ThinkingTime`, step-5a.md).
  - [x] Remove `TextViewContext.thinkingSeconds` and the seconds phrase
        (`thinkingPhrase`) with their last reader,
        `hiddenThinkingLabel`; `CoalescedClause`'s doc names thinking's
        amount as tokens. Done in 5a.
  - [x] Delete docs/follow-ups/scrubbed-thinking.md (answered by D4/D9;
        Anton). Deleted 2026-11-25.
  - [x] Done by 5a's D2 (`transcriptItems`, `messageStreams`, …).
        Rename src/tui/transcript/transcript.ts's generic and adjective
        names (Anton, 2026-10-31, review of steps 1-2): `state:
        StreamingMessage` → `streamingMessage`, `items: TranscriptItems`
        → `transcriptItems`, `streaming: Map<string, StreamingComponent>`
        → a name for its key (`streamingComponentsByParentToolUseId`),
        `live: StreamingComponent | undefined` → `streamingComponent`;
        and any others the rewrite touches.
- [ ] Step 6: formatted messages on elements (Anton, 2026-11-25, in
      5b's derisk). Own spec, after 5b.
  - Why: `tail` and `prompt` ignore the SDK stream and emit from
    entries alone, since stream merging (one code path for live and
    historical output; the file lags the stream by a few hundred ms).
    `MessageProjector` (src/core/session/messages.ts) rebuilds SDK-shaped
    message records from entries so that `MessageFormatter` (built for
    the SDK stream) could render them unchanged. So `--type messages`
    no longer forwards SDK messages: its records are reconstructed, and
    the reconstruction drops whatever doesn't fit a message (every
    attachment, hence every hook output). An entry's only parsed form
    should be its elements (step 5's success criterion 1).
  - Wanted: formatted messages render a session's elements, built by
    `entryElements`; hook outputs attach to their tools in the
    withholding pass, with 5b's attached-output level rule.
    `MessageProjector`, `projectEntries`, `MessageRecord`,
    `ControlRecord`'s projection and `MessageFormatter` go. The real SDK
    stream is `--type events` filtered to `sdkEvent`; there is no
    separate formatting path for it, so `format messages` stops reading
    SDK message records (`FormatInput`'s `messages` variant, and
    sdk-message.ts's builders if nothing else reads them).
  - Spacing as in the TUI (Anton, 2026-11-26; step-5.md's Spacing):
    `MessageFormatter.chunk` puts a blank line before every block (a
    message, a run line, a held-lines group) at any level, and joins one
    message's elements with no blank line at any level. Wanted: each
    shown element its own block, spaced (`spacedBlock`) at collapsed or
    above, joined by `joinBlocks`; both move from
    src/tui/components/spacing.ts to src/view/style/. Streamed output
    stays byte-equal to whole output, so the formatter carries whether
    its output ends blank. Speaker headers are spaced (proposal).
  - Source: live output renders from the session state as things
    resolve, so it can show what the entry stream lacks. Output from a
    file shows only what the file records; that a live view shows more
    than a replay of the same session is accepted (Anton, 2026-11-25:
    sometimes the user wants information only available live).
  - Open for the derisk: what `--type messages --json` emits once the
    projector is gone, and who reads it. docs/session-views.md and
    docs/stream-merging.md are the background.
  - [x] 2026-11-29: derisked with Anton (IMPLEMENTATION IDEAS, "Step 6
        derisk"); subagent note in docs/follow-ups/subagent-activity.md.
  - [ ] Usage sketch elements-as-data/step-6.sketch.ts: drafted
        2026-11-29; review rounds ed3cf2f, b2cfd8d, ba76e4a addressed
        2026-11-30 (ATTENTION LOG 1–13). Round 2c39e4a addressed
        (ATTENTION LOG 14–15). Phasing approved (Anton,
        2026-11-30): (1) the resolution buffer in core, the TUI on it,
        banners as notices; (2) the transcript formatter, the `format
        transcript` rename, the `--json` rule. Type design approved for
        writing the spec.
  - [ ] Step 6 spec: overview step-6.md and phase spec step-6a.md
        written and critiqued 2026-11-30 (step-6b.md waits for 6a);
        step-6a.md's Open 1–5 await Anton, then his review. Work log
        continues in step-6.md.
- [ ] Critical review (spec skill's review.md)

## Tensions

- **dependency-cruiser counts type-only cycles** (step 2). The SPEC kept
  `toolResultsOfContent` in sdk-render.ts, but element.ts imports
  `UserTurnPart` from there, so it moved to its own file
  (tool-results-of-content.ts, now in src/view/element/).
- **Core may not import view** (step 2). `HookAdditionalContext` is the
  return type of a core reader (`hookAdditionalContext`), so it lives in
  src/core/session/file.ts rather than beside the elements.
- **An evidence claim was false** (step 2). The Tests section said "some resolved
  entries have `output_tokens_details: null`"; the captures show null
  only on live frames and `<synthetic>` messages. The SDK test pins what
  the code relies on (Task 2.1).
- **Readonly depth** (review; resolved by Anton, 2026-10-31: recursive).
  The element types were readonly envelopes over the SDK's mutable
  types. Now `ToolResult.content` and `ApiMessageFacts.usage` are
  type-fest's `ReadonlyDeep<…>` (Anton, 2026-11-01: a generic type
  belongs in a library, not in element/) and
  `UserTurnPart`'s fields are readonly; compile-time only, the builders
  still share references with their input.

# ATTENTION LOG

Step 6 derisk, rounds of 2026-11-29/30 (chat; sketch TDCs in ed3cf2f,
b2cfd8d, ba76e4a).

1. **Catch: uuid-less entries "never resolve" / "never enter the
   merge".** Stated twice; Anton corrected the first, the second he
   accepted and built on until the agent found `eventNodes` stamps them
   (`event.uuid`, session stream only). Cause: `SessionModel.enqueueEntry`'s
   comment ("uuid-less entries never reach the trees") read as a fact
   about resolution. Fix: phase 1 states it where the trees take entries
   (`SessionTrees`): "uuid-less entries resolve through the hub's stamp;
   the trees skip them only because a tree node needs an entry uuid".
2. **Catch: types rebuilding what `AgentEvent`/`AgentState` already
   own.** `Resolution`, `NoticeEvent` beside `Notice`, `ControlFacts` +
   `entryControls` (a second fold), `MessageControl` (comments on F4,
   `Resolution`, `NoticeEvent`/`Notice`, `ControlFacts`, `entryControls`,
   `MessageControl`, the call site "not obvious it's a fold"). Fix: spec
   skill, usage sketch: for each new type, name the existing type that
   carries the same information and why it can't serve; reviewer lens
   checks the sketch for it.
3. **Catch: a union wider than its producers.** Notices in the tree's
   `Element` (F7 of the first sketch); `ResolvedNode`'s optional `id`
   and its `entry` field (sum types in disguise); `SessionResolvedNode`
   allowing a history node that is not an entry. CLAUDE.md already has
   the rules (context-dependent field, total functions). Fix: reviewer
   lens on every new type in a sketch against CLAUDE.md's type rules
   before it is shown.
4. **Catch: unverified claim presented as fact.** F5: "`format
   messages` rejects events JSONL as today", and the byte-equality
   guarantee built on it; `tail --type events --json` exists. Fix: a
   friction states its facts with the file they come from.
5. **Catch: interface copied from the abstraction being replaced.** The
   buffer mirrored `SessionModels` (hold/release, then return values
   with no ordering, a history field a caller may skip); Anton: design
   from what the caller brings and expects back, and let the constructor
   take the callback so history comes first. Cause: the spec skill says
   to start from the existing abstractions, which pulled toward their
   shape even though the work exists because that shape is unsatisfying.
   Fix: spec skill, type design: "when a change exists because an
   abstraction is unsatisfying, write the caller's expectation first
   (what it brings, what it gets back, in what order), then the type".
6. **Catch: information dropped by a variant.** `EntryResolvedNode`
   dropped the query twin, `unseen` was a separate variant for an empty
   node. CLAUDE.md's "YAGNI cuts behaviour, not information" covers it.
   Fix: the reviewer lens of 3.
7. **Catch: names.** `Resolver` (it doesn't resolve), `Resolution`,
   `queryMessageElements` → `sdkMessageElements`, `live`,
   `ModelChangedElement` outside `NoticeElement`, `Notice` wrapped in
   `NoticeElement`. CLAUDE.md naming rules cover each. Fix: the
   reviewer lens of 3, extended to names.
8. **Catch: friction entries that asked nothing.** F3 (explained a
   choice, no decision), F5 of the second sketch ("what's the
   question?"). Fix: spec skill, friction list: "each friction ends in a
   question with options; an explanation with no decision goes in the
   sketch's comments".
9. **Understanding: why the TUI needs the pending events** ("is this
   flush? lookahead?"). The TUI renders query frames before they
   resolve and swaps in the entry at resolution; nothing in the sketch
   said so. Fix: F9 in the sketch; phase 1 documents it on
   `pendingEvents` and at `renderHistory`.
10. **Understanding: `controlApplied` vs the `permission-mode` entry**
    (F4: "conceptually they should be matched up?"). Yes; the merge
    can't pair stamped events. Fix: recorded in the Step 6 derisk
    (twins rule).
11. **Decision: the live leg folds AgentEvents; the transcript shows
    events no entry records.** Raised as a question (reading 1 vs 2).
12. **Decision: rename `format messages` → `format transcript`, `--type
    transcript`; `--json` picks `entries`.** The rename could have been
    raised when the input stopped being SDK messages.
13. **Decision: subagent activity hidden in `format`; controls from
    entries, shown on change; the TUI keeps its prompt-text map; the
    session followed is the query session.** Raised as questions.
14. **Catch: structural questions answered with edits.** Several
    comments asked to think a structure through (the buffer's shape,
    `ResolvedNode`'s variants); the agent edited the sketch each time,
    turning a discussion into slow review rounds. Fix (to settle in the
    end-of-spec review of this log): a spec-skill line, "a comment that
    asks to think a structure through gets options in chat; edit after
    converging". An agent's "from now on" promise is not a fix: only
    the environment persists.
15. **Catch: a callback argument needed by one variant only.** `state`
    beside `ResolvedNode`, with `stateAtCut` as filler for history
    entries; and `resolvedEntry` merging both variants, which forced an
    unreachable branch when the renderer split them again. Fix: landed
    during this round as CLAUDE.md's second "sum type in disguise"
    bullet (beside an existing sum type); a reviewer lens per entry 3.
16. **Decision: variant names `history` / `subscription`** (Anton), for
    the phase each comes from.
