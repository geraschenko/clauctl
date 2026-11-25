// Usage sketch for phase 5b (step-5.md, IMPLEMENTATION IDEAS, "5b
// derisk"): the call sites first, the types beside them. Not compiled.
// Sections follow the implementation order: 1 the level rule, 2
// entryElements without EntryContent, 3 the TUI on elements.
//
// FRICTION LIST
// F1. A hook output's level needs its call's *shown* level (a value:
//     click-to-expand gives each tool its own), which `elementLevel`'s
//     `levelOf` cannot supply. Answer: a second function for attached
//     outputs, taking the call's level; `elementLevel` keeps the
//     element-only rules (Anton, 2026-11-25).
// F2. Round down to the call's shown level itself, not
//     `atLeastCollapsed` of it (Anton): the TUI's tool already passes its
//     risen level, and the tree usually shows rows one-line, where
//     raising a hook row above its call row is wrong.
// F3. Attached outputs' levels are decided by `showAtLevel` from the
//     tool's level and travel in the tool's `ShownElement`; views render
//     the levels given; coalesced shows at one-line (Anton, 2026-11-25).

// ── 1. The level rule (src/view/element-view/element-level.ts) ──────

/** The element's level under the policy. A tool rises to at least
 *  collapsed on an abnormal stop, allow feedback, or an attached hook
 *  output whose own level is not hidden. A hook output with a known call
 *  takes its level from `attachedHookOutputLevel` instead. */
export declare function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (elementKind: ElementKind) => Level,
): Level | "collapsed";

/** An attached hook output's level: hidden with a hidden call; allow
 *  feedback at its own level (the user's typed text shows in full);
 *  otherwise the lower of its own level and `callLevel`, the call's
 *  shown level (risen, in the TUI). Always a `Level`: unlike
 *  `elementLevel`, nothing here rises. */
export declare function attachedHookOutputLevel<Level extends ExpansionLevel>(
  hookOutput: HookOutput,
  callLevel: Level,
  levelOf: (elementKind: ElementKind) => Level,
): Level;

// Where the levels travel (Anton, 2026-11-25, answering F3's revisit):
// `showAtLevel` decides a tool's attached outputs' levels from the tool's
// own level, so every sink gets them from the one function it already
// calls, and the TUI's tool component passes its own (risen) level.
// src/view/element-view/shown-element.ts:

/** An attached hook output at its level; an output whose level is
 *  coalesced shows at one-line (no run to join under a tool), a hidden
 *  one is dropped. */
export interface ShownHookOutput {
  readonly hookOutput: HookOutput;
  readonly level: LinesLevel;
}

export type ShownElement =
  | {
      readonly element: Element;
      readonly level: "coalesced";
      readonly clause: CoalescedClause;
    }
  | {
      readonly element: Exclude<Element, ToolElement>;
      readonly level: LinesLevel;
    }
  | {
      readonly element: ToolElement;
      readonly level: LinesLevel;
      readonly hookOutputs: readonly ShownHookOutput[];
    };

/** A shown element at a lines level: what `elementView.render` takes. */
export type LinesShownElement = Extract<
  ShownElement,
  { readonly level: LinesLevel }
>;

export declare function showAtLevel(
  element: Exclude<Element, ToolElement>,
  level: Exclude<ExpansionLevel, "hidden">,
): ShownElement;
/** A call at `level`, its attached outputs at attachedHookOutputLevel. */
export declare function shownTool(
  tool: ToolElement,
  level: Exclude<ExpansionLevel, "hidden">,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement;

// elementView.render(shownElement: LinesShownElement, context) replaces
// render(element, level, context); the tool view draws each
// ShownHookOutput through the hook output's element view at its level.

// Call site: the tree (src/view/tree/tree-lines.ts), one pass. A call's
// row precedes its hook rows, so its level is known by then.
const callLevelByToolUseId = new Map<string, ExpansionLevel>();
// for every shown tool row (a hook row whose call wasn't recorded falls
// back to elementLevel, which hides it with a hidden call kind):
//   callLevelByToolUseId.set(element.toolCallId, rowLevel)
// for a hook output with a call:
//   const callLevel = callLevelByToolUseId.get(hookOutput.toolUseId);
//   level = callLevel === undefined ? elementLevel(element, levelOf)
//                                   : attachedHookOutputLevel(element.hookOutput, callLevel, levelOf);

// Policy (src/view/presentation-policy/presets.ts, DEFAULT_SOURCE):
//   anyEventHook("context", "one-line"),   // was hidden (Anton, 2026-11-25)
// POLICY_SYNTAX_HELP keeps its sentence ("… hidden when the call is
// hidden"); a cap stated as "above" would read as line order.

// ── 2. entryElements without EntryContent (src/view/element/) ───────

/** The entry's elements, in order; empty when it has none. Classifies the
 *  entry itself (`EntryContent` and `AttachmentContent` go). A user
 *  entry gives its turn's elements (its interrupt marker alone, else its
 *  parts), then its tool results as toolResult elements: today they are
 *  dropped (step-5.md, Known defect). */
export declare function entryElements(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly Element[];

/** The tree's row element for an entry with no elements
 *  (src/view/entry-row/entry-placeholder.ts): today's `orDefault`
 *  defaults (an empty assistant text with the message's facts, an empty
 *  prompt part of the turn's text kind, an id-less UNKNOWN_TOOL_CALL
 *  result). */
export declare function entryPlaceholder(entry: SessionEntry): Element;

// Call site: entryRow (src/view/entry-row/entry-row.ts).
const builtElements = entryElements(entry, thinkingSeconds, callOf);
const rowElements =
  builtElements.length === 0 ? [entryPlaceholder(entry)] : builtElements;

// Call site: the TUI's appendEntry places `builtElements` (section 3); an
// empty list appends nothing and claims no uuid.
// `userContent` stays (format's user-message reader). `userMessageElements`
// stays exported (live user frames build with it, section 3);
// `attachmentElement` takes the attachment's fields, not AttachmentContent.

// F4. `entryPlaceholder` needs per-kind facts (the turn's text kind, the
//     message's facts), so it classifies the entry again: a second pass
//     over one entry, but only for empty ones. Alternative: one
//     placeholder for all kinds (`{ kind: "other", summary: entry.type }`),
//     a visible change in the tree. Decided: the per-kind defaults
//     (Anton, 2026-11-25).

// ── 3. The TUI on elements (src/tui/transcript/, src/tui/components/) ─

// Frames (transcript-frames.ts). Both carry elements; neither carries a
// parsed message any more.

/** What a user message builds (`userMessageElements`, then its results). */
export type UserFrameElement =
  InterruptMarkerElement | UserTurnPartElement | ToolResultElement;

export interface UserFrame {
  readonly uuid: UUID | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  /** Its turn (the interrupt marker alone, else the parts), then its
   *  results; a replay's turn is empty. */
  readonly elements: readonly UserFrameElement[];
}

/** `messageId` owns the stream (`MessageStreams.finalizeBlock`). */
export interface AssistantFrame {
  readonly uuid: UUID;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  readonly messageId: string;
}

export declare function messageUserFrame(
  message: Extract<SDKMessage, { type: "user" }>,
  callOf: (toolCallId: string) => ToolCall | undefined,
): UserFrame;
// `entryUserFrame` and `entryAssistantFrame` go: an entry's frame fields
// come from the entry, its elements from `entryElements` (below).
// `pendingFrameElements(frame)` becomes `pendingFrameElements(betaMessage,
// frame)`; `entryFrameElements(betaMessage, entry)` becomes
// `entryElements(entry, callOf)`, wrapping section 2's with the entry's
// thinking seconds.

// Placement (transcript.ts). One function places any element list by
// kind, so the live path and the entry path share it.
class Transcript {
  appendEntry(entry: SessionEntry): void {
    this.transcriptElements.trackEntry(entry);
    if (!transcriptShows(entry)) return;
    const callOf = (id: string) => this.transcriptItems.tool(id)?.call;
    this.placeElements(
      {
        uuid: queuedCommandSourceUuid(entry) ?? entry.uuid,
        parentToolUseId: null,
        timestampMs: timestampMs(entry.timestamp),
      },
      this.transcriptElements.entryElements(entry, callOf),
      "resolved",
      this.parentUserTurnItem(entry),
    );
  }

  /** Turns one message's elements (a live frame's or an entry's) into
   *  transcript items, routing each element by kind:
   *  - thinking, assistantText, tool: gathered into one assistant item
   *    (`appendAssistant`), which adds a tool item per tool;
   *  - userTurnPart: gathered into one user-turn item, or, when all are a
   *    command's output, attached under `outputTarget`'s command (an
   *    entry's `parentUuid` turn; a live frame has none, F6);
   *  - toolResult: onto its tool item; with no tool item (D7), its own
   *    item;
   *  - hookOutput: onto its call's tool item; with no tool item, its own
   *    item;
   *  - every other kind: its own `ElementItem`.
   *  It claims the uuid (`renderedUuids`) when it adds an item or
   *  attaches output to one; the message's other arrival then adds
   *  nothing, though its results still go onto their tools. */
  private placeElements(
    entryFrame: {
      readonly uuid: UUID | undefined;
      readonly parentToolUseId: string | null;
      readonly timestampMs: number | undefined;
    },
    elements: readonly Element[],
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): void {}
}
// Its switch on `element.kind` names every kind (no default).
// appendUser(frame, part, outputTarget) keeps its subagent rule (a nested
// frame places only its results) and calls placeElements; the compact
// summary frame and `local_command_output` build their one element
// (compactSummary; a slashCommandOutput part) and place it the same way;
// `compact_boundary` builds a compactBoundary element.

// resolve's replace path (replaceItem). A user turn's entry replaces the
// turn's parts when it has any, and its results go onto their tools: the
// same placement minus the uuid claim. `replaceUserTurn` and its
// EntryContent checks go.
//   const elements = this.transcriptElements.entryElements(entry, callOf);
//   item.kind === "userTurn": the userTurnPart elements, when any, to
//     item.component.updateContent; the toolResult ones onto their tools.
//   item.kind === "assistant": the assistant kinds to updateContent, as today.

// Items (transcript-item.ts): `AttachmentItem` becomes
export interface ElementItem extends ItemKey {
  kind: "element";
  component: ElementComponent;
}

// Components.

/** One element as its own transcript item, at `elementLevel` under
 *  `levelOf`; renders through `elementView` (src/tui/components/element.ts).
 *  Replaces AttachmentComponent, CompactSummaryComponent, `compactBanner`
 *  and the interrupt marker's banner. */
export declare class ElementComponent extends CachedLinesComponent {
  constructor(
    element: Element,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  );
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
  coalescedClauses(): readonly CoalescedClause[] | undefined;
}

/** A user turn: its parts, each at its own level through `showAtLevel`;
 *  output parts attach under the turn's command. */
export declare class UserTurnComponent extends Container {
  constructor(
    elements: readonly UserTurnPartElement[],
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  );
  /** Re-renders from `elements`; attached output and `levelOf` carry over. */
  updateContent(elements: readonly UserTurnPartElement[]): void;
  /** True when attached; false when the turn has no command, or its
   *  command already holds output (the caller places them standalone). */
  attachOutput(elements: readonly UserTurnPartElement[]): boolean;
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
}
// The text kind rides on each element (`UserTurnPartElement.textKind`),
// so the constructor's `textKind` goes; `UserTurnExpansionLevels`,
// `CommandExpansionLevels` and `userTurnExpansionLevels` go.
// user-message.ts and user-command.ts render through `elementView.render`
// (an output through `placedUserTurnPart`); `userTurnPartView` leaves the
// element-view barrel.

export declare class ToolExecutionComponent extends CachedLinesComponent {
  /** Any attached hook output (today: contexts only), placed at
   *  `attachedHookOutputLevel` of the tool's shown level (section 1, F3). */
  addHookOutput(hookOutput: HookOutput): void;
}

// F5. Where the entry path gets `AssistantFrame.messageId` (it matches a
//     live stream to its message). Decided: from the entry's assistant
//     elements' `apiMessageFacts` (Anton, 2026-11-25); an entry with no
//     assistant elements needs no frame.
// F6. A command's output goes directly under its command, as a tool's
//     result goes under its call (Anton, 2026-11-25), whatever landed in
//     between (a steered `!` runs while the agent works, so assistant
//     text, tools and attachments can land first; the policy decides what
//     shows). Today the live path picks the output's target by position:
//     `lastUserTurnItem` walks back from the newest item, skips attachment
//     items, and takes the next item if it is a user turn; anything else
//     in between sends the output to its own item. The entry path already
//     links by identity: the output entry's `parentUuid` names the
//     command's entry (`parentUserTurnItem`). A live frame carries no such
//     link (SDKLocalCommandOutputMessage: content, uuid, session_id; a
//     user frame's `<local-command-stdout>` has no parent field).
//     Decided (Anton, 2026-11-25): link only by `parentUuid`. A live
//     output frame always renders as its own item; when its entry
//     resolves and its `parentUuid` names a command's user turn, the item
//     moves under that command (`TranscriptItems.remove`, then
//     `attachOutput`). `lastUserTurnItem` goes. In the plain `!ls` case
//     the move closes the blank line between command and output, a
//     one-line shift. Assumption to pin: a live output frame's uuid is its
//     entry's, so `resolve` finds the item it rendered.
// F7. An entry's elements are, in practice, all assistant kinds, all
//     user kinds (parts, marker, results), or one other element. The flat
//     `readonly Element[]` doesn't say so, so `placeElements` gathers by
//     kind and would also handle a mix that never occurs. A sum type
//     saying it (assistant | user | single) would bring back EntryContent's
//     classification. Decided: the flat list (Anton, 2026-11-25).
