// Usage sketch: Transcript split (step-5a.md, first Tension).
// DRAFT, not approved. Types first, then the call sites in transcript.ts
// that use them; friction list at the end.
//
// Transcript keeps: the two-source merge (renderedUuids, itemsByUuid,
// firstRender, resolve, replaceItem), dispatch (append*, appendEntry),
// user-turn routing, and levels/toggles (until stage 5). It delegates:
//   - where items live      → TranscriptItems (deepened)
//   - open streams          → MessageStreams (new)
//   - frame/stream elements → TranscriptElements (new)

// ─── src/tui/transcript/transcript-items.ts (deepened) ──────────────────

/** Every item of the transcript, top-level (resolved part, then pending
 *  part) or nested under its subagent tool, and the tools by id. Knows
 *  alone where an item lives. */
export declare class TranscriptItems {
  /** `hint`: a coalesced run's expand hint, top-level and nested alike.
   *  `pendingBoundary`: drawn between the parts when given. */
  constructor(
    hint: () => string | undefined,
    pendingBoundary: Component | undefined,
  );
  /** Among the tool `parentToolUseId`'s nested items when it names a known
   *  tool (the first gives the tool its subagent transcript), else
   *  top-level in `part` (TranscriptItems' part rules, unchanged); ahead of
   *  `before` when `before` is in the same list. A tool item becomes
   *  findable through `tool`. */
  insert(
    item: TranscriptItem,
    parentToolUseId: string | null,
    part: ItemPart,
    before?: TranscriptItem,
  ): void;
  /** `item` out of wherever it is (no-op if absent); a removed pending
   *  head lets the unkeyed items behind it resolve. */
  remove(item: TranscriptItem): void;
  resolveThrough(uuid: UUID): void;
  tool(toolUseId: string): ToolExecutionComponent | undefined;
  /** Every tool component, top-level and nested (the toggles, until
   *  stage 5). */
  tools(): Iterable<ToolExecutionComponent>;
  /** The top-level items in order (output targets; the toggles' user
   *  turns and attachments). */
  topLevel(): readonly TranscriptItem[];
  /** The parts and boundary as one component (coalescedRunsComponent). */
  component(): Component;
  clear(): void;
}

// ─── src/tui/transcript/message-streams.ts (new) ────────────────────────

/** One open API message (StreamingComponent today, moved here). */
export interface MessageStream {
  readonly component: AssistantMessageComponent;
  readonly item: AssistantItem;
}

/** The open API message per `parent_tool_use_id`: folds its events into
 *  its component, takes finalized blocks out of it, and closes it. */
export declare class MessageStreams {
  /** `streamElements`: the elements a stream's message shows so far. */
  constructor(
    streamElements: (streamingMessage: StreamingMessage) => AssistantElement[],
  );
  /** `message_start`: `item` (holding `component`) now shows the stream. */
  open(
    parentToolUseId: string | null,
    message: BetaMessage,
    item: AssistantItem,
  ): void;
  /** A delta or block event, into the stream's component; no-op when no
   *  stream is open at `parentToolUseId`. */
  fold(parentToolUseId: string | null, event: BetaRawMessageStreamEvent): void;
  /** The stream showing `frame`'s message, with the frame's block taken
   *  out of it (once per uuid); undefined when the open stream is another
   *  message's (the file side lagging). */
  finalizeBlock(frame: AssistantFrame): MessageStream | undefined;
  /** `message_stop`: the stream, no longer open; its item is the caller's
   *  to remove. */
  close(parentToolUseId: string | null): MessageStream | undefined;
  clear(): void;
}

// ─── src/tui/transcript/transcript-elements.ts (new) ────────────────────

/** Frames and streams as elements, with what the elements need from
 *  outside the frame: cwd and thinking time. */
export declare class TranscriptElements {
  /** An entry's timestamp (every entry, shown or not) and cwd. */
  trackEntry(entry: SessionEntry): void;
  setCwd(cwd: string | undefined): void;
  /** A top-level query record's time: the next pending frame's thinking
   *  counts from it. */
  stamp(timestampMs: number | undefined): void;
  /** A query frame's elements (thinking seconds since the last stamp;
   *  none nested). */
  pendingFrameElements(frame: AssistantFrame): readonly AssistantElement[];
  /** An entry's frame's elements (thinking seconds since its parent
   *  entry). */
  entryFrameElements(
    frame: AssistantFrame,
    entry: SessionEntry,
  ): readonly AssistantElement[];
  streamElements(streamingMessage: StreamingMessage): AssistantElement[];
  clear(): void;
}

// ─── Call sites in transcript.ts ────────────────────────────────────────

class Transcript {
  private readonly items: TranscriptItems;
  private readonly elements = new TranscriptElements();
  private readonly streams = new MessageStreams((streamingMessage) =>
    this.elements.streamElements(streamingMessage),
  );

  constructor(
    container: Container,
    presentationPolicy: PresentationPolicy,
    showResolvedBoundary = false,
  ) {
    this.items = new TranscriptItems(
      () => this.hint(),
      showResolvedBoundary ? new PendingBoundaryComponent() : undefined,
    );
  }

  // rebuild and batch stay (friction 1). rebuild is the walk on change:
  // it groups runs and marks continued thinking, and caches the result; a
  // frame renders only what is cached.

  private appendStreamEvent(message: StreamEventMessage, part: ItemPart): void {
    switch (message.event.type) {
      case "message_start": {
        const item = this.attachAssistant(
          this.newAssistantComponent([]),
          message.parent_tool_use_id,
          undefined,
          part,
          undefined,
        );
        this.streams.open(
          message.parent_tool_use_id,
          message.event.message,
          item,
        );
        return;
      }
      case "message_stop": {
        const stream = this.streams.close(message.parent_tool_use_id);
        if (stream !== undefined) {
          this.forgetAssistantComponent(stream.component); // until stage 5
          this.items.remove(stream.item);
        }
        return;
      }
      default:
        this.streams.fold(message.parent_tool_use_id, message.event);
    }
  }

  private appendAssistant(
    frame: AssistantFrame,
    part: ItemPart,
    elements: readonly AssistantElement[],
  ): void {
    const ownStream = this.streams.finalizeBlock(frame);
    const isTopLevel = frame.parentToolUseId === null;
    if (isTopLevel && this.renderedUuids.has(frame.uuid)) {
      return;
    }
    if (isTopLevel) {
      this.elements.stamp(frame.timestampMs);
    }
    // … attachAssistant / attachToolCall as today, inserting through
    // this.items.insert(item, frame.parentToolUseId, part, ownStream?.item)
  }
  // appendMessage:  this.appendAssistant(frame, part, this.elements.pendingFrameElements(frame))
  // appendEntry:    this.appendAssistant(frame, part, this.elements.entryFrameElements(frame, entry))
  // applyToolResults, attachHookContext: this.items.tool(id)
  // lastUserTurnItem: this.items.topLevel().findLast(…)
}

// ─── Friction ───────────────────────────────────────────────────────────
//
// 1. rebuild/batch stay. Today runs regroup at every render (a walk over
//    every item per frame); the walk moves back into rebuild, on change,
//    cached. A stream delta calls rebuild only when its item switches
//    between giving a clause and giving lines (`itemClauses(item) ===
//    undefined` differs before and after); other deltas re-render only
//    their own run line or item. batch keeps a load at one rebuild.
//    Keepers (proposed): a test counting item walks over a batch of N
//    appends (linear) and per render (none); rebuild's doc cites
//    docs/follow-ups/old/large-sessions.md.
// 2. (accepted) assistantComponents (the toggles' list) needs the stream's component
//    forgotten at close. Stage 5 removes the list; until then
//    `forgetAssistantComponent` stays in Transcript.
// 3. (accepted) appendAssistant takes its elements instead of thinking seconds, so
//    the caller picks the pending or entry rule; replaceItem uses
//    entryFrameElements too.
// 4. Thinking amounts, option (a), through element data: sketched below.

// ═══ Thinking amounts on the message's first shown thinking element ═══
// Each message's thinking amounts (tokens and seconds) show on its first
// shown thinking block only. Element data carries the decision, so a
// clause and its lines agree and CoalescedClause.amountKey goes. Revised
// in review from a first draft (ThinkingTime.thought { count:
// ThinkingCount { tokens, seconds } }, withThinkingCount): see step-5a.md,
// Tension "A message's thinking tokens repeat".

// ─── Library: src/view/element/element.ts ───────────────────────────────

/** Sources give still-thinking or thought (StreamFacts.thinkingTime);
 *  only a sink's fold gives thought-continued: the message's amounts
 *  show on an earlier shown block. A thought block's tokens are its
 *  message's (`apiMessageFacts.usage`). */
export type ThinkingTime =
  | { readonly kind: "still-thinking" }
  | { readonly kind: "thought"; readonly seconds: number | undefined }
  | { readonly kind: "thought-continued" };

// ─── Library: src/view/element-view/continued-thinking.ts (new) ─────────

/** `element` as shown after the shown elements before it, the last shown
 *  thought block among them being `lastThoughtMessageId`'s: a thought
 *  block of that message becomes thought-continued. Returns the element
 *  and the last thought block's message id the next shown element sees. */
export declare function markContinuedThinking<E extends Element>(
  element: E,
  lastThoughtMessageId: string | undefined,
): { readonly element: E; readonly lastThoughtMessageId: string | undefined };

/** One unit's shown elements (a message's, an entry's) in a sink's order,
 *  and the last shown thought block's message id through them and the
 *  units before them: the next unit's `lastThoughtMessageId`. */
export interface ShownElementGroup {
  readonly shownElements: readonly ShownElement[];
  readonly lastThoughtMessageId: string | undefined;
}

/** `markContinuedThinking` over a unit's shown elements in order. */
export declare function markContinuedThinkingShown(
  shownElements: readonly ShownElement[],
  lastThoughtMessageId: string | undefined,
): ShownElementGroup;

// thinking-element-view.ts: a thought block's clause amount and header
// read tokens from `apiMessageFacts.usage` and seconds from the block; a
// thought-continued block shows no amounts and no summary line (its text
// alone at collapsed and expanded); no amountKey.

// ─── Client: format (messages.ts) ───────────────────────────────────────

let lastThoughtMessageId: string | undefined; // formatter state, per stream key
for (const element of shownMessageElements) {
  const marked = markContinuedThinking(element.element, lastThoughtMessageId);
  lastThoughtMessageId = marked.lastThoughtMessageId;
  print(showAtLevel(marked.element, element.level));
}

// ─── Client: tree (tree-lines.ts) and format entries ────────────────────
// A row's incoming id is its parent row's outgoing one (the parent chain
// is the order; format entries uses stream order); a hidden row
// (undefined) passes its incoming id on.
export interface EntryRow extends EntryMarks, ShownElementGroup {
  readonly shownElements: readonly [ShownElement, ...ShownElement[]];
}
declare function entryRow(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  lastThoughtMessageId: string | undefined,
): EntryRow | undefined;

// ─── Client: TUI ────────────────────────────────────────────────────────
// rebuild's walk (on change, never per frame) folds the id through each
// item list in order (top-level, and each subagent transcript's own):
//   lastThoughtMessageId = item.component.markContinuedThinking(lastThoughtMessageId)
// for assistant items; other items pass it through.
declare class AssistantMessageComponent {
  /** Marks its shown elements after `lastThoughtMessageId`'s
   *  (`markContinuedThinkingShown`); returns the id after its last. Its
   *  memo keys on the incoming id, so only a component whose marks
   *  changed re-renders. */
  markContinuedThinking(
    lastThoughtMessageId: string | undefined,
  ): string | undefined;
}
