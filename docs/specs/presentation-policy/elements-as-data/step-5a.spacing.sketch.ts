// Derisk sketch: levels decided before rendering, spacing inside the lines.
// Replaces step-5a.sketch.ts's `spaced(width)` (F3) and everything
// src/tui/components/spacing.ts grew around it. Not compiled.
//
// Decisions (Anton, 2026-11-18 – 2026-11-21):
// - whitespace-only text is never a shown element in the TUI and the
//   formatters (`withoutBlankText`); the tree shows it; whitespace-only
//   thinking is redacted thinking;
// - no view declines a level because of the width;
// - once elementLevel decides every level, views render exactly the level
//   they are given: no decline branches, return types say so;
// - spacing: a spaced block carries its blank lines; where two blocks
//   meet, two blank lines become one (at the junction only, never inside a
//   block's lines);
// - a stream's thinking reads "Thinking", not "Thought";
// - an expand hint sits at the end of the last line and never adds one;
//   the sink passes it in `PresentationContext`, the view places it.

// ── 1. Element views: a clause, or lines at exactly the given level ──────
//
// Today a view may render above the level asked for (a decline), so a
// sink learns the shown level only after rendering at a width. Every
// decline is width-free: coalesced → one-line for every element that
// gives no clause, coalesced → collapsed for a failed call (and its
// result). The split below lets elementLevel decide both before
// rendering, and deletes every decline branch.

// src/view/element-view/element-view.ts
export interface ElementView {
  /** The element's clause in a coalesced run; undefined when it gives
   *  none (text, user-turn parts, controls, boundaries, banners, redacted
   *  thinking, a failed call). */
  clause(element: Element): CoalescedClause | undefined;
  /** The element's lines at `level`, wrapped or cut to the context's
   *  width, the stop mark on the summary line, the context's expand hint
   *  at the end of the last line when the next level shows more. The
   *  level is the one given, so the lines are the whole rendering
   *  (Anton, 2026-11-21: a `…View` converts data to lines through
   *  `render`). */
  render(
    element: Element,
    level: LinesLevel,
    context: PresentationContext,
  ): readonly string[];
}

// src/view/element-view/element-rendering.ts
// Gone: ElementRendering, LinesRendering, PartRendering's `rendering`
// union, singleLineRendering (its callers return their one line).
// Stays: CoalescedClause, PresentationContext, with one field more:
export interface PresentationContext {
  readonly style: Style;
  readonly width: number;
  readonly markdownTheme: MarkdownTheme | undefined;
  readonly hyperlinks: boolean;
  readonly expandHint?: string;
  /** The sink draws more under the element at the next level than the
   *  element holds (a subagent's transcript under its call): the next
   *  level shows more whatever the view finds. */
  readonly sinkShowsMoreBelow?: true;
}

// The view families split the same way. Each family's clause takes no
// width; its lines take a LinesLevel.
// src/view/element-view/tool-view/tool-view.ts
export interface ToolLayoutView<A> {
  /** The call's clause: amount 1, pending without a result; undefined on
   *  an error result. */
  clause(
    args: A,
    toolName: string,
    result?: ToolResult,
  ): CoalescedClause | undefined;
  render(
    args: A,
    level: LinesLevel,
    context: ToolViewContext,
    result?: ToolResult,
  ): ToolLayoutRendering; // its coalesced variant gone; see F2
  link?(args: A): string | undefined;
  readonly hiddenWhilePending?: true;
}
export interface ToolView<A> {
  clause(
    args: A,
    toolName: string,
    result?: ToolResult,
  ): CoalescedClause | undefined;
  render(
    args: A,
    level: LinesLevel,
    context: ToolViewContext,
    result?: ToolResult,
  ): CallLines; // { lines; nextLevelShowsMore }, was PartRendering
  renderResult(/* unchanged */): ResultPartRendering;
  callArg(args: A, cwd: string | undefined): string | undefined;
  readonly hiddenWhilePending?: true;
}
// src/view/element-view/attachment-view/attachment-view.ts
export interface AttachmentView<P> {
  clause(payload: P, type: string): CoalescedClause;
  render(
    payload: P,
    wireTexts: readonly string[] | undefined,
    level: LinesLevel,
    context: AttachmentViewContext,
  ): readonly string[];
}
// TextView, UserTurnPartView: `render(…, level: LinesLevel, context)`
// returning lines; they give no clause, so no clause method.

// ── 2. elementLevel decides the shown level ──────────────────────────────

// src/view/element-view/element-level.ts
/** `levelOf` of the element's policy key, raised by an abnormal stop or
 *  allow feedback. Sinks that may coalesce take `shownElement`, which
 *  adds the coalesced declines; a lines-only `levelOf` (format events)
 *  needs only this. */
export declare function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (elementKind: ElementKind) => Level,
): Level | "collapsed";
// elementLevel has no blank-text rule: blank text keeps its policy key
// and its origin, and the tree shows it at one-line, as today.

// src/view/element/element-builders.ts (beside the builders)
/** The elements without whitespace-only text (assistant text, a
 *  user-turn part's text, a compact summary): the TUI's and the
 *  formatters' elements, which show nothing for it. Thinking is never
 *  dropped for its text: elementKind reads blank thinking as
 *  thinkingRedacted (§5). */
export declare function withoutBlankText(
  elements: readonly Element[],
): Element[];
// Call sites: the TUI's frame and entry paths beside suppressNoResponse
// (streamElements, frameElements), format messages, format events. Not
// the tree. Run membership then needs no lines check: no element those
// sinks level is blank. A preset putting text above one-line still
// renders blank text as `[]`, but no sink hands it one.

// src/view/element-view/shown-element.ts  (from entry-row.ts)
/** An element at the level it shows at; at coalesced with its clause, so
 *  no sink asks a view for a clause it might lack (Anton, 2026-11-21). */
export type ShownElement =
  | {
      readonly element: Element;
      readonly level: "coalesced";
      readonly clause: CoalescedClause;
    }
  | { readonly element: Element; readonly level: LinesLevel };
/** The element at `elementLevel`, coalesced only with a clause: a failed
 *  call (or its result) declines to collapsed, any other element
 *  without a clause to one-line; undefined when hidden. */
export declare function shownElement(
  element: Element,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement | undefined;
/** The elements' `shownElement`s, hidden ones dropped. */
export declare function shownElements(
  elements: readonly Element[],
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement[];
// Sinks that may coalesce (the TUI components, format messages'
// assistantSlots and slotBlocks, entryRow) take ShownElements; none calls
// `elementView.clause`. format's ElementOutput is built from one.
// entryRow: `const [first, ...rest] = shownElements(elements, levelOf);`
// entryRowView renders a coalesced ShownElement as one-line (a row has
// no run); EntryRendering.elementRenderings: readonly (readonly string[])[].
//
// Derived signatures (Anton, 2026-11-21):
//   - element-view internals split: thinkingClause/thinkingLines,
//     hookOutputClause/hookOutputLines, toolClause/toolLines/
//     toolResultLines, controlLines, compactBoundaryLines;
//   - tool-view: renderCoalesced → toolClause(toolName, result, phrases):
//     CoalescedClause | undefined; withHeader, withOutcome, layoutBody
//     lose the coalesced case;
//   - attachment-view: wireTextRendering → wireTextLines(…, level:
//     LinesLevel): readonly string[]; attachmentClause(type);
//   - withExpandHint loses `indent` (B8: the hint never takes a line);
//   - elementOutput loses its "rendered below level" throw.

// ── 3. Spacing ───────────────────────────────────────────────────────────

// src/tui/components/spacing.ts
/** Lines that keep a blank line from their neighbours: one above, one
 *  below; none stays none. */
export declare function spacedBlock(lines: readonly string[]): string[];
/** The blocks' lines in order; where two meet, two blank lines become
 *  one. A block's own lines are never merged. */
export declare function joinBlocks(
  blocks: readonly (readonly string[])[],
): string[];
// Gone: SpacedComponent, SpacedLines, spacedLines, stackSpaced,
// isSpacedLevel, every `spaced(width)`. No level or flag crosses a
// component boundary: whoever renders an element at collapsed or above
// wraps its lines in spacedBlock; placers only joinBlocks.
//   - AssistantMessageComponent: each shown element's lines, spacedBlock
//     at collapsed and expanded; joinBlocks; then the OSC 133 zone wraps
//     the content inside the outer blank lines (prompt-zone.ts: zone
//     marks on a blank line make it non-blank, so the zone goes on before
//     padding, never after).
//   - ToolExecutionComponent, AttachmentComponent: likewise for their one
//     element.
//   - UserTurnComponent, bannerComponent, CompactSummaryComponent:
//     spacedBlock, as today's look, until 5b puts them on element levels.
//   - PendingBoundaryComponent, a coalesced run's line: never spaced.
//   - The transcript keeps the edge blank lines of its first and last
//     blocks.

// ── 4. Placement ─────────────────────────────────────────────────────────

// src/tui/transcript/transcript-item.ts
// PlainItem.component: Component (no interface over components).

// src/tui/transcript/coalesced-runs.ts
/** The item's clauses in a coalesced run; undefined when it stands
 *  alone (user turns, plain items, an item with lines). */
export declare function itemClauses(
  item: TranscriptItem,
): readonly CoalescedClause[] | undefined;
/** The parts as one component: within each part, each run of items with
 *  clauses draws as its coalesced line, any other item as its own lines;
 *  runs end at a part's edge; joinBlocks across all the parts. */
export declare function coalescedRunsComponent(
  parts: readonly (readonly TranscriptItem[])[],
  hint: () => string | undefined,
): Component;

// src/tui/components/assistant-message.ts
export declare class AssistantMessageComponent extends CachedLinesComponent {
  constructor(
    elements: readonly AssistantElement[],
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
    markdownTheme?: MarkdownTheme,
    outputPad?: number,
  );
  updateContent(elements: readonly AssistantElement[]): void;
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
  setOutputPad(padding: number): void;
  /** Its shown thinking and text elements' clauses when every one is
   *  coalesced; undefined when any shows lines (it stands alone). */
  coalescedClauses(): readonly CoalescedClause[] | undefined;
  // private shownElements(): readonly ShownElement[], memoized on
  // [elements, levelOf]; private paddedLines(element, level: LinesLevel,
  // lines). The cache key and computeLines as today.
}

// ── 5. A stream's thinking is still thinking ─────────────────────────────

// src/view/element/element.ts
/** How long the thinking took: still going (a stream's block), or done,
 *  with its seconds when known. */
export type ThinkingTime =
  | { readonly kind: "still-thinking" }
  | { readonly kind: "thought"; readonly seconds: number | undefined };
export interface ThinkingElement {
  readonly kind: "thinking";
  /** Empty or whitespace-only: redacted (no text to show). */
  readonly text: string;
  readonly thinkingTime: ThinkingTime; // was thinkingSeconds?: number
  readonly apiMessageFacts: ApiMessageFacts;
}
// assistantElements(betaMessage, { cwd, thinkingTime }); streamElements
// passes still-thinking, frames and entries pass thought with their
// seconds (TimeTracker, the parent rule, or undefined).
// The thinking view:
//   - clause: still-thinking: pending, phrase "Thinking"; thought: as
//     today ("thought for N tokens");
//   - header above coalesced: still-thinking "Thinking…", no count;
//   - elementKind: thinkingRedacted only for thought with blank text, so
//     a stream's block before its first delta is not redacted.
// B6 changes: a stream's coalesced thinking joins its run as "Thinking",
// then the entry brings "thought for N tokens".

// ── 6. The nested subagent transcript is a part ──────────────────────────

// src/tui/components/tool-execution.ts
export declare class ToolExecutionComponent extends CachedLinesComponent {
  constructor(
    toolElement: ToolElement,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  );
  get call(): ToolCall;
  updateResult(result: ToolResult): void;
  addHookOutput(hookOutput: HookOutput): void;
  /** The facts its message's entry carries (the stop reason), which the
   *  query frame it was built from lacked. */
  updateApiMessageFacts(apiMessageFacts: ApiMessageFacts): void;
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
  /** Its subagent's transcript: drawn below its lines at expanded; below
   *  expanded its presence sets `sinkShowsMoreBelow`, so the call's last
   *  line carries the expand hint. Set when the first nested item
   *  arrives. */
  setSubagentTranscript(subagentTranscript: Component): void;
  /** Its clause when it shows at coalesced; undefined otherwise. */
  coalescedClauses(): readonly CoalescedClause[] | undefined;
}
// Gone: addSubagentChild, addSubagentChildBefore, the separate hint line.

// src/tui/transcript/transcript.ts (call sites)
//   private readonly nestedItemsByToolUseId = new Map<string, TranscriptItem[]>();
//   attachAssistant / attachToolCall, nested branch: insert into the
//     tool's nested items, before the stream's item when given; on the
//     first one: parent.setSubagentTranscript(
//       coalescedRunsComponent([nestedItems], () => this.hint()));
//   replaceItem, for each ToolElement of the rebuilt elements:
//     this.toolComponents.get(element.toolCallId)
//       ?.updateApiMessageFacts(element.apiMessageFacts);

// ── FRICTION ─────────────────────────────────────────────────────────────
//
// F1. One `render` signature for every LinesLevel (Anton): one-line's
//     single line is the view's contract, not a type. Readers of a
//     one-line rendering take `lines[0] ?? ""`.
// F2. ToolLayoutRendering loses its coalesced variant (clauses come from
//     `clause`) and keeps `level` as its discriminant (Anton): its shapes
//     differ per level (one-line has no body, expanded no
//     nextLevelShowsMore), and TypeScript narrows on a field, not on the
//     argument the caller passed. A mapped `ToolLayoutAt<L>` would remove
//     the repetition at the price of casts in every view's body.
// F3. The hint never adds a line (Anton): withExpandHint's `mayCut`
//     says which of the two is cut when the hint does not fit beside the
//     last line. True (one-line summaries, tool lines, attachment lines:
//     already clipped summaries): the line's end, as today. False
//     (collapsed or expanded conversation text: assistant text, thinking,
//     a prompt's words, which are never cut): the hint, ending in `…`;
//     no hint when not even that fits.
// F4. A message mixing a coalesced element with lines still drops the
//     clause. Unchanged Tension: reachable only when a frame is lost or
//     late.
// F5. `sinkShowsMoreBelow` is a TUI fact on a shared context; format and
//     the tree never set it. The alternative, the component adding the
//     hint after rendering, is what puts a second line under a one-line
//     call today. Accepted (Anton): format and the tree never set
//     expandHint either.
//
// ── COST ─────────────────────────────────────────────────────────────────
//
// §1 touches every view: 13 tool-view files, 11 attachment-view files,
// text, user-turn-part, thinking, hook-output, control, compact-boundary
// and abnormal-stop views, and their sinks (format messages and events,
// entry-row-view, the TUI components). Mechanical, but most of 5a's
// diff; it lands first, as its own change. Review effort belongs on the
// deleted decline branches matching elementLevel's rules.
