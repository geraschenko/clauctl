// Usage sketch for phase 5a of docs/specs/presentation-policy/
// elements-as-data/step-5.md: the TUI's assistant messages and tools on
// elements. Every assistant frame, streaming or final, is a BetaMessage
// built by `assistantElements`; `AssistantMessageComponent` holds the
// message's elements and `ToolExecutionComponent` a `ToolElement`, each
// levelled by `elementLevel` with the transcript's `levelOf`. Not
// compiled; implementation makes it real.
//
// BEHAVIOUR CHANGES (what the parity recapture should show, and nothing
// else)
//
// B1. Stop notices ("Response was truncated before completion.",
//     "Error: the model refused…") go; the element headers begin with
//     the stop mark (`[max_tokens]`, `[refusal]`), the tool's call line
//     included (its `ToolElement` now carries `apiMessageFacts`).
// B2. Thinking blocks render one by one, not joined.
// B3. Thinking above one-line keeps the header `Thought for N tokens
//     (5s)` (Anton, for now: he will try it). Coalesced thinking is a run
//     clause in tokens (`Thought for N tokens`), summed per run
//     (`amountKey`), not `Thought for 4s`.
// B4. Redacted thinking shows, under its own policy key
//     `thinking-redacted` (default coalesced: a clause joining its run's
//     thinking; above that, `Thought for N tokens (5s) (text
//     redacted)`), added ahead of 5a in a side change (Anton).
// B5. A tool's level comes from `elementLevel`: the allow-feedback and
//     abnormal-stop raises apply to it.
// B7. Spacing (F3): a blank line separates two neighbours exactly when
//     either renders at collapsed or above; one-line and coalesced
//     neighbours sit on consecutive lines. Tool components lose their
//     leading blank line, so one-line calls read one per line.
// B6. A live stream's coalesced thinking joins its run's line (F2), as
//     `Thought` until the entry brings its count; `Thinking…` goes.
//
// FRICTION LIST (each awkward call site, with its answer or a question)
//
// F1. `AssistantItem.rendered` only told a finalized item from an open
//     stream (`itemClauses`). Answer: dropped, with the check: a stream
//     gives its clauses like any item (F2).
// F2. A stream never coalesced (`itemClauses` gave undefined), so at a
//     coalesced thinking level the streaming component drew its own
//     label (`Thinking… (ctrl+t to show)`); a lone component cannot draw
//     a clause. Answer: the stream gives its clauses like any item, so
//     live thinking joins its run's line, which changes as the stream
//     grows (Anton: option (a)).
// F3. The design (approved by Anton; the rule is his, B7). Today each
//     component leads with its own blank line (tool components' `""`,
//     the user prompt's, the assistant message's Spacer). A rule over
//     two neighbours belongs to whoever places them, so propose: no
//     component draws a leading blank line, and every component reports
//     whether it shows spaced, `spaced(width): boolean` (true when it
//     renders anything at collapsed or above; a coalesced run's line is
//     never spaced). The part container (`coalescedRunsComponent`) adds
//     one blank line between neighbours when either is spaced, and
//     `AssistantMessageComponent` applies the same rule between its own
//     elements. A blank line "after" an element is then the next
//     neighbour's gap, added when that neighbour arrives. The same rule
//     for `format messages` and the tree is not 5a's: listed for step-5.md
//     as a follow-up.
// F4. `levelOf`'s type is spelled out at every component. Answer: stays
//     inline, as `entryRow`'s; the transcript holds one closure per
//     toggle state (`Transcript.levelOf`), and components' caches key on
//     its identity.
// F5. The tool component's `updateResult` and `addHookOutput` fit the
//     new need (the component replaces its `ToolElement`), so they stay;
//     `call` becomes a getter over the element.
// F6. sdk-render.ts's file comment ("ALL claude-specificity of the TUI
//     … the render model") no longer holds. Answer: the stream fold
//     moves to src/view/element/streaming-message.ts; sdk-render.ts keeps
//     the user-content parsing (`userText`, `UserTurnPart`,
//     `userTurnParts`) as user-turn-parts.ts (Anton).
// F7. `NO_RESPONSE_REQUESTED` mirrors the CLI's wording, and nothing
//     pins it. Answer: a tests/sdk/ assertion (Anton) that a session
//     file carries the synthetic assistant text; the constant names it.
//     The trigger to use: FINDINGS.md (compact-boundary-injection) saw
//     it on a file ending at a tool result; the TUI's comment says after
//     local commands. Implementation picks the cheaper one that
//     reproduces.
// F8. Thinking seconds for a subagent frame. Today only top-level frames
//     get seconds (`TimeTracker` follows the top-level records). Answer:
//     unchanged; a nested frame's elements get `thinkingSeconds:
//     undefined`, as does a stream's partial.
// F10. The OSC 133 constants and the zone wrapping are duplicated in
//     assistant-message.ts and user-message.ts (both custom, not ports).
//     Answer: one module, src/tui/components/prompt-zone.ts, holding
//     the three sequences and `withPromptZone(lines)`; both components
//     call it. Its own logical change, ahead of the rest of 5a.

// ─── src/view/element/element.ts ─────────────────────────────────────

/** What one assistant message builds into (`assistantElements`). */
export type AssistantElement =
  ThinkingElement | AssistantTextElement | ToolElement;

// ─── src/view/element/element-builders.ts ────────────────────────────

// Return type named; body unchanged.
export declare function assistantElements(
  message: BetaMessage,
  streamFacts: StreamFacts,
): AssistantElement[];

// ─── src/view/element/streaming-message.ts (from sdk-render.ts) ──────

/** One assistant API message as its stream has delivered it so far. */
export interface StreamingMessage {
  /** `message_start`'s message with the blocks folded so far: live, so
   *  `stop_reason` is null and `usage` has no thinking count. */
  readonly partial: BetaMessage;
  /** By the API's block index; a slot is undefined before its
   *  `content_block_start` and after `withoutBlock`. Every block type is
   *  kept (`assistantElements` decides what builds). */
  readonly blocks: readonly (BetaContentBlock | undefined)[];
}

export declare function beginMessage(message: BetaMessage): StreamingMessage;

/** Text and thinking deltas extend their block; tool-input JSON,
 *  signatures and citations are not accumulated (the finalized frame
 *  carries them). */
export declare function foldStreamEvent(
  streamingMessage: StreamingMessage,
  event: BetaRawMessageStreamEvent,
): StreamingMessage;

export declare function withoutBlock(
  streamingMessage: StreamingMessage,
  index: number,
): StreamingMessage;

// Deleted: render-types.ts (`RenderBlock`, `RenderAssistant`,
// `StopReason`), `renderAssistant`, `toStopReason`, `renderBlockOf`;
// EntryContent's assistant variant loses `message` (keeps
// `betaMessage`).

// ─── src/tui/transcript/suppress-no-response.ts ──────────────────────

/** The text the CLI synthesizes as an assistant message after a local
 *  command; claude never shows it. (Keeper: F7.) */
export const NO_RESPONSE_REQUESTED = "No response requested.";

/** No elements for a message of assistant text alone reading
 *  NO_RESPONSE_REQUESTED; the elements otherwise. */
export declare function suppressNoResponse(
  elements: readonly AssistantElement[],
): readonly AssistantElement[];

// Deleted: thinking.ts (`hasThinking`).

// ─── src/tui/transcript/transcript-frames.ts ─────────────────────────

export interface AssistantFrame {
  readonly uuid: UUID;
  readonly parentToolUseId: string | null;
  /** undefined: arrival time (`TimeTracker`). */
  readonly timestampMs: number | undefined;
  /** As the API sent it; its `id` owns the stream
   *  (`StreamingComponent.apiMessageId`). */
  readonly betaMessage: BetaMessage;
}
// `apiMessageId` and `rendered` go. `messageAssistantFrame(message)`
// reads `message.message`; `entryAssistantFrame(entry, content)` reads
// `content.betaMessage` (5b reroutes it).

// ─── src/tui/transcript/time-tracker.ts ──────────────────────────────

// `TimeTracker` keeps its interface; `secondsSincePrevious` is
// `secondsSince(this.lastEntryAtMs, atMs ?? Date.now())` (record-time.ts),
// and its `timestampMs` goes (transcript-frames.ts imports record-time's).

// ─── src/tui/transcript/transcript-item.ts ───────────────────────────

export interface AssistantItem extends ItemKey {
  kind: "assistant";
  component: AssistantMessageComponent;
}
// `rendered` goes (F1); itemClauses:
//
//   case "assistant":
//   case "tool":
//   case "attachment":
//     return item.component.coalescedClauses(width);

// ─── src/tui/components/assistant-message.ts ─────────────────────────

export declare class AssistantMessageComponent extends Container {
  /** The message's elements as `assistantElements` built them; tool
   *  elements render as their own components and only withhold the
   *  OSC 133 zone (a message with tool calls gets none). */
  constructor(
    elements: readonly AssistantElement[],
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
    markdownTheme?: MarkdownTheme,
    outputPad?: number,
  );
  updateContent(elements: readonly AssistantElement[]): void;
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
  /** Its thinking and text elements' clauses at `width`: per element at
   *  `elementLevel`, hidden or rendering no lines gives none, coalesced
   *  its clause; undefined when any element renders lines (it stands
   *  alone). */
  coalescedClauses(width: number): readonly CoalescedClause[] | undefined;
  /** Whether any of its elements renders at collapsed or above (F3). */
  spaced(width: number): boolean;
  setOutputPad(padding: number): void;
  render(width: number): string[];
}
// Each thinking and text element renders through `elementView.render`
// at `elementLevel(element, levelOf)` behind the output pad, `●` over
// the pad on assistant text above one-line (as today), with a blank
// line between two shown elements when either is spaced (F3).
//
// Deleted: `AssistantExpansionLevels`, `setExpansionLevels`,
// `setThinkingSeconds`, `hiddenThinkingLabel`, `assistantTextLayout`'s
// view field, the stop notices; transcript-levels.ts's
// `assistantExpansionLevels`. In src/view/element-view/: `thinkingView`,
// `thinkingPhrase` and `displayThinkingSeconds` (thinking-phrase.ts),
// `TextViewContext`; `markdownTextView` leaves index.ts.

// ─── src/tui/components/tool-execution.ts ────────────────────────────

export declare class ToolExecutionComponent extends CachedLinesComponent {
  constructor(
    toolElement: ToolElement,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  );
  get call(): ToolCall;
  /** Replace the element's result. */
  updateResult(result: ToolResult): void;
  /** Append to the element's hook outputs. */
  addHookOutput(hookOutput: HookOutput): void;
  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void;
  addSubagentChild(component: Component): void;
  addSubagentChildBefore(component: Component, sibling: Component): void;
  coalescedClauses(width: number): readonly CoalescedClause[] | undefined;
  /** Whether its rendering is at collapsed or above (F3). */
  spaced(width: number): boolean;
  render(width: number): string[];
}
// Its level is `elementLevel(this.toolElement, this.levelOf)` (B5); the
// cache key is `[levelOf, toolElement, expand hint]`. Deleted:
// `setExpansionLevel`, the separate `result`/`hookOutputs`/`cwd`/
// `toolCallId` fields, `element()`.

// ─── call sites: src/tui/transcript/transcript.ts ────────────────────

// A new field, `levelOf`: the one closure the components get, rebuilt
// with each toggle:
//
//   private levelOf = this.transcriptLevelOf();
//   private transcriptLevelOf(): (elementKind: ElementKind) => ExpansionLevel {
//     const { presentationPolicy, transcriptToggles } = this;
//     return (elementKind) =>
//       transcriptLevel(elementKind, presentationPolicy, transcriptToggles);
//   }
//
//   setShowThinking(show) {
//     this.transcriptToggles = { ...this.transcriptToggles, showThinking: show };
//     this.levelOf = this.transcriptLevelOf();
//     for (const component of this.assistantComponents) component.setLevelOf(this.levelOf);
//     for (const tool of this.toolComponents.values()) tool.setLevelOf(this.levelOf);
//     this.applyAttachmentLevels(); // 5b: setLevelOf too
//     this.rebuild();
//   }
//
// appendStreamEvent:
//
//   if (message.event.type === "message_start") {
//     const component = this.newAssistantComponent([]);
//     …
//     this.streaming.set(key, { component, state: beginMessage(message.event.message), … });
//   }
//   …
//   live.state = foldStreamEvent(live.state, message.event);
//   live.component.updateContent(this.streamElements(live.state));
//
//   private streamElements(streamingMessage: StreamingMessage): AssistantElement[] {
//     return assistantElements(streamingMessage.partial, { cwd: this.cwd, thinkingSeconds: undefined });
//   }
//   (finalizeStreamBlock calls it too.)
//
// appendAssistant:
//
//   const ownStream = live?.apiMessageId === frame.betaMessage.id ? live : undefined;
//   …
//   const thinkingSeconds = isTopLevel
//     ? this.timeTracker.secondsSincePrevious(frame.timestampMs)
//     : undefined;
//   if (isTopLevel) this.timeTracker.stamp(frame.timestampMs);
//   const elements = suppressNoResponse(
//     assistantElements(frame.betaMessage, { cwd: this.cwd, thinkingSeconds }),
//   );
//   const item = this.attachAssistant(this.newAssistantComponent(elements), …);
//   …
//   for (const element of elements) {
//     if (element.kind === "tool") {
//       this.attachToolCall(element, frame.parentToolUseId, uuid, part, ownStream);
//     }
//   }
//
// attachToolCall(toolElement: ToolElement, …):
//
//   const tool = new ToolExecutionComponent(toolElement, this.levelOf);
//   this.toolComponents.set(toolElement.toolCallId, tool);
//
// replaceItem, assistant case (5a still routes on EntryContent):
//
//   } else if (content.kind === "assistant") {
//     const thinkingSeconds = entryThinkingSeconds(entry, (uuid) =>
//       this.timestampMsByUuid.get(uuid),
//     ); // F9's proposal
//     item.component.updateContent(suppressNoResponse(
//       assistantElements(content.betaMessage, { cwd: this.cwd, thinkingSeconds }),
//     ));
//   }
//
// F9. `replaceItem` re-renders a frame's item from its entry, and the
//     entry's thinking elements need seconds again. Answer (Anton): a
//     resolved item uses the parent rule, as `format entries` and the
//     tree; a pending one the `TimeTracker` estimate. The transcript
//     records every entry it is handed (`trackTimestamps` into
//     `timestampMsByUuid`, before the `transcriptShows` filter), and
//     `replaceItem` and `appendEntry` build with
//     `entryThinkingSeconds(entry, (uuid) => timestampMsByUuid.get(uuid))`;
//     no item stores a figure. Entries arrive in file order, parent
//     first; a missing parent gives no seconds (Anton, 2026-11-16).
