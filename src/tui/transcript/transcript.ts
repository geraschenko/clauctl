/**
 * Transcript: the single source of truth for transcript content.
 * Live attach (interactive-mode/interactive-mode.ts) and render-from-file
 * (scripts/tui-parity/render-session.ts) both render through this class, so
 * the two paths cannot drift. It owns the transcript components — streaming
 * fold, tool components, user/assistant blocks, banners — while the caller
 * keeps everything that is not transcript content: pending/status/queue
 * areas and autocomplete side effects.
 *
 * Each uuid's visible content renders once (`renderedUuids`), whichever
 * side delivers it first — the query stream's frame or the session file's
 * entry; the loser still does its non-content work (a `user` frame resolves
 * tool results, an `assistant` frame takes its block out of the stream it
 * owns). Streams are owned by API `message.id`, not transcript uuid: the
 * two sides are delayed independently, so the stream open at a key need
 * not belong to the message arriving. A stream renders a whole response's
 * partials; the CLI files each content block as its own `assistant`
 * message, which renders as its own item ahead of the stream and leaves
 * the partial (`StreamingComponent.finalizedUuids`); `message_stop` drops
 * the stream. `itemsByUuid` lets a resolved entry re-render its frame's
 * item in place (`replaceItem`).
 *
 * The transcript is two item lists, resolved then pending: see
 * `TranscriptItems`.
 *
 * A compaction summary's entry says so (`isCompactSummary`); its frame
 * carries no flag, so a boundary frame's `preserved_messages.anchor_uuid`
 * names the summary frame expected immediately after it (the anchor is
 * the boundary itself when there is none: a rewind, a bare wipe).
 *
 * Top-level content is kept as an ordered item list and the container's
 * children are rebuilt from it on every change (once per `batch`), because
 * runs of coalesced items fold into single lines ("Thought for 4s, read 2
 * files (ctrl+o to expand)") that form and disband as the toggles change the
 * items' levels (`coalesced-line.ts`). Thinking durations: `TimeTracker`.
 */

import type { PresentationPolicy } from "../../view/presentation-policy/index.ts";
import type { UUID } from "node:crypto";
import { type Component, Container } from "@earendil-works/pi-tui";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { HookOutput } from "../../core/session/hook-output.ts";
import { hookContextDisplayText } from "../../core/protocol/index.ts";
import { AssistantMessageComponent } from "../components/assistant-message.ts";
import { PendingBoundaryComponent } from "../components/pending-boundary.ts";
import { ToolExecutionComponent } from "../components/tool-execution.ts";
import { isOutputPart, UserTurnComponent } from "../components/user-turn.ts";
import {
  attachmentElement,
  beginMessage,
  type Element,
  foldStreamEvent,
  withoutBlock,
  type StreamingMessage,
  type UserTurnPart,
  entryContent,
  type EntryContent,
  type RenderAssistant,
  type ToolResult,
} from "../../view/element/index.ts";
import {
  elementLevel,
  type ExpansionLevel,
  outputText,
  runSegments,
} from "../../view/element-view/index.ts";
import { bannerComponent, type Banner } from "./banner.ts";
import { CompactSummaryComponent, compactBanner } from "./compact-summary.ts";
import { keyHint } from "../keybindings.ts";
import { AttachmentComponent } from "../components/attachment.ts";
import { coalescedLineComponent, itemClauses } from "./coalesced-line.ts";
import { suppressNoResponse } from "./suppress-no-response.ts";
import { hasThinking } from "./thinking.ts";
import { systemBanner } from "./system-banner.ts";
import { TimeTracker } from "./time-tracker.ts";
import {
  type AssistantFrame,
  entryAssistantFrame,
  entryUserFrame,
  messageAssistantFrame,
  messageUserFrame,
  type UserFrame,
} from "./transcript-frames.ts";
import { TranscriptItems, type ItemPart } from "./transcript-items.ts";
import {
  type AssistantItem,
  type ToolItem,
  type TranscriptItem,
  type UserTurnItem,
} from "./transcript-item.ts";
import {
  assistantExpansionLevels,
  transcriptLevel,
  transcriptShows,
  userTurnExpansionLevels,
  type TranscriptToggles,
} from "./transcript-levels.ts";

interface StreamingComponent {
  component: AssistantMessageComponent;
  state: StreamingMessage;
  /** The top-level item to drop at `message_stop`; undefined for subagent
   *  streams. */
  item: AssistantItem | undefined;
  /** The API message id from `message_start`: the stream's owner. */
  apiMessageId: string;
  /** Uuids of the response's `assistant` messages seen so far, from either
   *  side: the CLI emits one per content block, in block order, between
   *  the block's `content_block_start` and `content_block_stop`
   *  (tests/sdk/stream-classification.test.ts), so the count is the next
   *  block index to leave the partial. */
  finalizedUuids: Set<UUID>;
}

export class Transcript {
  private readonly container: Container;
  /** Ordered top-level transcript content; container children derive
   *  from it on every rebuild. */
  private readonly items = new TranscriptItems();
  /** Live streaming component per parent_tool_use_id ("" = top level). */
  private readonly streaming = new Map<string, StreamingComponent>();
  /** ALL tool components (top-level and subagent-nested), for result
   *  resolution, nesting, and the expand toggle. */
  private readonly toolComponents = new Map<string, ToolExecutionComponent>();
  /** Every assistant component, for the thinking toggle's levels. */
  private readonly assistantComponents: AssistantMessageComponent[] = [];
  /** Uuids whose visible content is on screen: a top-level item, a
   *  command-output attachment, or hook context under its tool. A prompt's entry keys the run's last
   *  member; a steer's attachment keys its `source_uuid`. */
  private readonly renderedUuids = new Set<UUID>();
  /** Replacement lookup for `replaceItem` and the parent lookup of a
   *  command-output entry (`parentUserTurnItem`), whose command may have
   *  resolved long before — hence a map over both parts, kept for the
   *  conversation's lifetime. */
  private readonly itemsByUuid = new Map<UUID, AssistantItem | UserTurnItem>();
  /** For header path abbreviation (per-tool views). */
  private cwd: string | undefined;
  private transcriptToggles: TranscriptToggles = {
    toolsExpanded: false,
    showThinking: false,
    compactSummaryExpanded: false,
  };
  private readonly compactSummaries: CompactSummaryComponent[] = [];
  /** The last boundary frame's anchor, until the next top-level user
   *  frame (see file comment). */
  private expectedSummaryUuid: UUID | undefined;
  private timeTracker = new TimeTracker();
  /** Set inside `batch`: changes skip their rebuild, `batch` does one. */
  private rebuildDeferred = false;

  /** Drawn between the two parts on every rebuild when the
   *  `showResolvedBoundary` setting asks for it. */
  private readonly pendingBoundary: PendingBoundaryComponent | undefined;

  private readonly presentationPolicy: PresentationPolicy;

  constructor(
    container: Container,
    presentationPolicy: PresentationPolicy,
    showResolvedBoundary = false,
  ) {
    this.container = container;
    this.presentationPolicy = presentationPolicy;
    this.pendingBoundary = showResolvedBoundary
      ? new PendingBoundaryComponent()
      : undefined;
  }

  /**
   * Fold one SDK message into transcript components: stream events drive the
   * streaming component; a finalized assistant message replaces the stream
   * it owns (API message id) or renders whole; a user message renders as
   * the compact summary its boundary frame announced, else its turn (prompt
   * text, slash command) unless the CLI marked it a replay (command
   * output), then resolves tool results (unknown toolCallId → dropped;
   * parent_tool_use_id-routed content renders nested under the owning
   * component). The CLI never echoes a prompt; the daemon's dequeue echo
   * is that message. Query-side: the items land in the pending part.
   */
  append(message: SDKMessage): void {
    this.appendMessage(message, "pending");
  }

  /** Run `changes` with one rebuild at the end instead of one per change:
   *  a rebuild is linear in the item count, so a history replay rebuilding
   *  per append is quadratic. The container's children are stale until
   *  `changes` returns. */
  batch(changes: () => void): void {
    this.rebuildDeferred = true;
    try {
      changes();
    } finally {
      this.rebuildDeferred = false;
      this.rebuild();
    }
  }

  /** `append` with the part its keyed items join: the pending part for a
   *  query message, the resolved part for an entry's (`appendEntry`). */
  private appendMessage(message: SDKMessage, part: ItemPart): void {
    switch (message.type) {
      case "stream_event":
        this.appendStreamEvent(message, part);
        break;
      case "assistant":
        this.appendAssistant(messageAssistantFrame(message), part);
        break;
      case "user":
        this.appendUserMessage(message, part);
        break;
      case "conversation_reset":
        this.reset();
        break;
      case "system":
        this.appendSystem(message, part);
        break;
      case "result": {
        if (message.is_error) {
          this.addBanner({ text: `turn failed: ${message.subtype}` });
        }
        break;
      }
      // Bookkeeping that carries no transcript content; user-facing text
      // arrives as one of the messages handled above.
      case "tool_progress":
      case "auth_status":
      case "tool_use_summary":
      case "rate_limit_event":
      case "prompt_suggestion":
        break;
    }
  }

  private appendStreamEvent(
    message: Extract<SDKMessage, { type: "stream_event" }>,
    part: ItemPart,
  ): void {
    const key = message.parent_tool_use_id ?? "";
    if (message.event.type === "message_start") {
      const component = this.newAssistantComponent(undefined);
      const item = this.attachAssistant(
        component,
        message.parent_tool_use_id,
        undefined, // uuid
        part,
        undefined, // stream
      );
      this.streaming.set(key, {
        component,
        state: beginMessage(),
        item,
        apiMessageId: message.event.message.id,
        finalizedUuids: new Set(),
      });
      return;
    }
    const live = this.streaming.get(key);
    if (live === undefined) {
      return;
    }
    if (message.event.type === "message_stop") {
      // The response's end: every block has left the stream for its
      // own item (StreamingComponent.finalizedUuids), so what remains
      // is at most blocks the render model dropped.
      this.discardStream(key, live);
      return;
    }
    live.state = foldStreamEvent(live.state, message.event);
    live.component.updateContent(live.state.partial);
  }

  private appendAssistant(frame: AssistantFrame, part: ItemPart): void {
    const live = this.streaming.get(frame.parentToolUseId ?? "");
    // A mismatch is the file side lagging, not an error: the query
    // stream finalizes A before opening B, but A's entry can arrive
    // after B's message_start opened the stream at this key.
    const ownStream =
      live?.apiMessageId === frame.apiMessageId ? live : undefined;
    if (ownStream !== undefined) {
      this.finalizeStreamBlock(ownStream, frame.uuid);
    }
    const isTopLevel = frame.parentToolUseId === null;
    if (isTopLevel && this.renderedUuids.has(frame.uuid)) {
      return; // the entry rendered this message
    }
    const rendered = frame.rendered;
    const thinkingSeconds =
      isTopLevel && hasThinking(rendered)
        ? this.timeTracker.secondsSincePrevious(frame.timestampMs)
        : undefined;
    if (isTopLevel) {
      this.timeTracker.stamp(frame.timestampMs);
    }
    // A top-level item is keyed by the message; a stream's item never is.
    const uuid = isTopLevel ? frame.uuid : undefined;
    const item = this.attachAssistant(
      this.newAssistantComponent(rendered),
      frame.parentToolUseId,
      uuid,
      part,
      ownStream,
    );
    if (item !== undefined) {
      item.rendered = rendered;
      item.component.setThinkingSeconds(thinkingSeconds);
    }
    if (isTopLevel) {
      this.renderedUuids.add(frame.uuid);
      if (item !== undefined) {
        this.itemsByUuid.set(frame.uuid, item);
      }
    }
    for (const block of rendered.content) {
      if (block.type === "toolCall") {
        this.attachToolCall(
          block,
          frame.parentToolUseId,
          uuid,
          part,
          ownStream,
        );
      }
    }
    this.rebuild();
  }

  /** The block `uuid` leaves `stream`'s partial (once per uuid, whichever
   *  side delivers the message first). */
  private finalizeStreamBlock(stream: StreamingComponent, uuid: UUID): void {
    if (stream.finalizedUuids.has(uuid)) {
      return;
    }
    stream.state = withoutBlock(stream.state, stream.finalizedUuids.size);
    stream.finalizedUuids.add(uuid);
    stream.component.updateContent(stream.state.partial);
  }

  private attachToolCall(
    block: Extract<RenderAssistant["content"][number], { type: "toolCall" }>,
    parentToolUseId: string | null,
    uuid: UUID | undefined,
    part: ItemPart,
    stream: StreamingComponent | undefined,
  ): void {
    const tool = new ToolExecutionComponent(
      { name: block.name, input: block.arguments },
      this.cwd,
    );
    tool.setExpansionLevel(this.toolLevel(tool));
    this.toolComponents.set(block.id, tool);
    const parent = this.parentTool(parentToolUseId);
    if (parent === undefined) {
      const item: ToolItem = {
        kind: "tool",
        uuid,
        component: tool,
      };
      this.items.insert(item, part, stream?.item);
    } else if (stream === undefined) {
      parent.addSubagentChild(tool);
    } else {
      parent.addSubagentChildBefore(tool, stream.component);
    }
  }

  /** A top-level user frame is the compact summary its boundary frame
   *  announced, else a turn unless the CLI marked it a replay. */
  private appendUserMessage(
    message: Extract<SDKMessage, { type: "user" }>,
    part: ItemPart,
  ): void {
    const frame = messageUserFrame(message);
    const expectedSummaryUuid = this.expectedSummaryUuid;
    if (frame.parentToolUseId !== null) {
      this.appendUser(frame, part, undefined);
      return;
    }
    this.expectedSummaryUuid = undefined;
    if (frame.uuid !== undefined && frame.uuid === expectedSummaryUuid) {
      this.timeTracker.stamp(frame.timestampMs);
      // The summary's user message carries its text as a plain string.
      if (typeof message.message.content === "string") {
        this.renderCompactSummary(message.message.content, frame.uuid, part);
      }
      this.rebuild();
      return;
    }
    this.appendUser(frame, part, this.lastUserTurnItem());
  }

  /** `outputTarget`: see `addUserTurn`. A subagent's user frames (its task
   *  prompt) are not this conversation's turns; only their tool results
   *  land here. */
  private appendUser(
    frame: UserFrame,
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): void {
    if (frame.parentToolUseId === null) {
      this.timeTracker.stamp(frame.timestampMs);
      this.addUserContent(
        frame.interruptMarker,
        frame.parts,
        frame.textKind,
        frame.uuid,
        part,
        outputTarget,
      );
    }
    this.applyToolResults(frame.results);
    this.rebuild();
  }

  /** Forget the old conversation: it is no longer this surface's
   *  transcript. */
  private reset(): void {
    this.items.clear();
    this.streaming.clear();
    this.toolComponents.clear();
    this.assistantComponents.length = 0;
    this.compactSummaries.length = 0;
    this.renderedUuids.clear();
    this.itemsByUuid.clear();
    this.expectedSummaryUuid = undefined;
    this.timeTracker = new TimeTracker();
    this.addBanner({ text: "conversation reset" });
  }

  private appendSystem(
    message: Extract<SDKMessage, { type: "system" }>,
    part: ItemPart,
  ): void {
    // init and status carry only state, which the caller's fold covers;
    // they render nothing. commands_changed is a caller side effect.
    // Other subtypes (session_state_changed, hook and task lifecycle, …)
    // are operational chatter with no transcript content.
    if (message.subtype === "local_command_output") {
      // Steered `!` output: the CLI's own rendering (embedded ANSI
      // passes through the ⤷ block), attached to the preceding command.
      if (this.firstRender(message.uuid)) {
        this.addUserTurn(
          [{ kind: "commandOutput", text: message.content }],
          "injected",
          message.uuid,
          part,
          this.lastUserTurnItem(),
        );
      }
    } else if (message.subtype === "compact_boundary") {
      const anchorUuid =
        message.compact_metadata.preserved_messages?.anchor_uuid;
      this.expectedSummaryUuid =
        anchorUuid === message.uuid ? undefined : anchorUuid;
      this.addCompactBoundary(
        message.compact_metadata.pre_tokens,
        message.compact_metadata.post_tokens,
        message.uuid,
        part,
      );
    } else {
      const banner = systemBanner(message);
      if (banner !== undefined) {
        this.addBanner(banner);
      }
    }
  }

  private addCompactBoundary(
    preTokens: unknown,
    postTokens: unknown,
    uuid: UUID | undefined,
    part: ItemPart,
  ): void {
    if (this.firstRender(uuid)) {
      this.addPlain(
        bannerComponent({ text: compactBanner(preTokens, postTokens) }),
        uuid,
        part,
      );
    }
  }

  /** The interrupt marker as a banner when there is one, else the user
   *  turn of `parts`; claims `key` (`firstRender`) for a marker always,
   *  for parts only when there are any. */
  private addUserContent(
    marker: string | undefined,
    parts: readonly UserTurnPart[],
    textKind: UserTextKind,
    key: UUID | undefined,
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): void {
    if (marker !== undefined) {
      if (this.firstRender(key)) {
        this.addPlain(bannerComponent({ text: marker }), key, part);
      }
    } else if (parts.length > 0 && this.firstRender(key)) {
      this.addUserTurn(parts, textKind, key, part, outputTarget);
    }
  }

  /** Tool results onto their tool components (unknown toolCallId →
   *  dropped). */
  private applyToolResults(results: readonly ToolResult[]): void {
    for (const result of results) {
      this.toolComponents.get(result.toolUseId)?.updateResult(result);
    }
  }

  /** One user-turn item for `parts` under `uuid`. Parts that are all
   *  output (a command's stdout arrives as its own message) attach to
   *  `outputTarget` when it has a command to hold them, else render as a
   *  standalone output turn. */
  private addUserTurn(
    parts: readonly UserTurnPart[],
    textKind: UserTextKind,
    uuid: UUID | undefined,
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): void {
    if (parts.every(isOutputPart)) {
      const texts = parts.map(outputText).filter((text) => text !== undefined);
      if (texts.length === 0) {
        return;
      }
      if (outputTarget?.component.attachOutput(texts.join("\n")) === true) {
        this.rebuild();
        return;
      }
    }
    const component = new UserTurnComponent(
      parts,
      textKind,
      userTurnExpansionLevels(this.presentationPolicy, this.transcriptToggles),
    );
    const item: UserTurnItem = { kind: "userTurn", uuid, component };
    this.addItem(item, part);
    if (uuid !== undefined) {
      this.itemsByUuid.set(uuid, item);
    }
  }

  /** The output target of a query-side output frame, which carries no
   *  parent: the last item other than an attachment, when it is a user
   *  turn. */
  private lastUserTurnItem(): UserTurnItem | undefined {
    const last = [...this.items.resolved, ...this.items.pending].findLast(
      (item) => item.kind !== "attachment",
    );
    return last?.kind === "userTurn" ? last : undefined;
  }

  /** The output target of an entry: the user turn its `parentUuid` names
   *  (the command it answers), wherever that item now is. */
  private parentUserTurnItem(entry: SessionEntry): UserTurnItem | undefined {
    const parent =
      entry.parentUuid === undefined || entry.parentUuid === null
        ? undefined
        : this.itemsByUuid.get(entry.parentUuid);
    return parent?.kind === "userTurn" ? parent : undefined;
  }

  private renderCompactSummary(text: string, uuid: UUID, part: ItemPart): void {
    if (this.firstRender(uuid)) {
      const component = new CompactSummaryComponent(text);
      component.setExpansionLevel(
        transcriptLevel(
          { kind: "compactSummary" },
          this.presentationPolicy,
          this.transcriptToggles,
        ),
      );
      this.compactSummaries.push(component);
      this.addPlain(component, uuid, part);
    }
  }

  /**
   * Render one session entry as `append` renders its query message, from
   * its `entryContent`: a hook context renders under the tool it names
   * (docs/specs/permission-amend-allow.md, Transcript display), any other
   * attachment or hook output as its own item at its level; a steered prompt's
   * `queued_command` attachment is keyed by the prompt's own uuid.
   * Session-entry metadata (cwd) is read from the entry here. File-side:
   * the items land in the resolved part, so the caller delivers an entry
   * only once its uuid resolved (`resolve`, the history rebuild).
   */
  appendEntry(entry: SessionEntry): void {
    if (!transcriptShows(entry)) {
      return;
    }
    const part = "resolved";
    this.trackCwd(entry);
    const content = entryContent(entry);
    switch (content.kind) {
      case "compactBoundary":
        this.addCompactBoundary(
          content.preTokens,
          content.postTokens,
          entry.uuid,
          part,
        );
        return;
      case "compactSummary":
        if (entry.uuid !== undefined) {
          this.renderCompactSummary(content.text, entry.uuid, part);
        }
        return;
      case "attachment": {
        const element = attachmentElement(
          content,
          (id) => this.toolComponents.get(id)?.call,
        );
        if (
          element.kind === "hookOutput" &&
          element.hookOutput.detail.kind === "context"
        ) {
          this.attachHookContext(
            element.hookOutput,
            element.hookOutput.detail.content,
            entry.uuid,
          );
          return;
        }
        if (!this.firstRender(entry.uuid)) {
          return;
        }
        this.addItem(
          {
            kind: "attachment",
            uuid: entry.uuid,
            component: new AttachmentComponent(
              element,
              this.attachmentLevel(element),
            ),
          },
          part,
        );
        return;
      }
      case "userTurn":
      case "toolResults":
        this.appendUser(
          entryUserFrame(entry, content),
          part,
          this.parentUserTurnItem(entry),
        );
        return;
      case "assistant": {
        const frame = entryAssistantFrame(entry, content);
        if (frame !== undefined) {
          this.appendAssistant(frame, part);
        }
        return;
      }
      case "other":
        return;
    }
  }

  /** The hook's context under the tool it names (dropped when that tool
   *  is unknown); claims `uuid` (`firstRender`). */
  private attachHookContext(
    hookOutput: HookOutput,
    content: readonly string[],
    uuid: UUID | undefined,
  ): void {
    const tool = this.toolComponents.get(hookOutput.toolUseId);
    if (tool !== undefined && this.firstRender(uuid)) {
      tool.addHookContext(
        hookContextDisplayText(hookOutput.hookName, content.join("\n")),
      );
      this.rebuild();
    }
  }

  private trackCwd(entry: SessionEntry): void {
    if (typeof entry.cwd === "string") {
      this.cwd = entry.cwd;
    }
  }

  /**
   * The merge resolved `uuid`. The pending prefix through the last item
   * keyed `uuid` (its run; `ItemKey.uuid`), plus the unkeyed items after
   * it up to the next keyed item or open stream, joins the resolved part.
   * `entry` then re-renders the item whose content may differ between
   * frame and entry — the assistant item, or the user turn a dequeue echo
   * rendered ahead of the file (`replaceItem`; a tool item's call and
   * result are the same on both sides); with no such item it runs through
   * `appendEntry`, which renders what the frame did not and applies the
   * entry's tool results.
   */
  resolve(uuid: UUID, entry: SessionEntry | undefined): void {
    this.items.resolveThrough(uuid);
    if (entry !== undefined && transcriptShows(entry)) {
      // Branch on an item keyed `uuid`, not on `renderedUuids`: a user
      // frame's entry still carries the tool results only the file has.
      const item = this.itemsByUuid.get(uuid);
      if (item === undefined) {
        this.appendEntry(entry);
      } else {
        this.replaceItem(item, entry);
      }
    }
    // No rebuild for the move alone: the container is the concatenation
    // of the two parts, which the move leaves unchanged.
  }

  /** Re-render `item`, the frame's rendering of `entry`'s uuid, from the
   *  entry: what the file records can differ from what the stream carried.
   *  No-op for an assistant item whose entry is not an assistant message. */
  private replaceItem(
    item: AssistantItem | UserTurnItem,
    entry: SessionEntry,
  ): void {
    this.trackCwd(entry);
    const content = entryContent(entry);
    if (item.kind === "userTurn") {
      this.replaceUserTurn(item, content);
    } else if (content.kind === "assistant") {
      // An assistant frame carries `stop_reason: null`; its entry the
      // final value.
      const rendered = suppressNoResponse(content.message);
      item.rendered = rendered;
      item.component.updateContent(rendered);
      this.rebuild();
    }
  }

  /** A user turn's entry is the file's record of the dequeue echo (a merged
   *  run's joined text, a steer's attachment) and carries the tool results
   *  only the file has. */
  private replaceUserTurn(item: UserTurnItem, content: EntryContent): void {
    if (content.kind === "userTurn" && content.parts.length > 0) {
      item.component.updateContent(content.parts);
    }
    if (content.kind === "userTurn" || content.kind === "toolResults") {
      this.applyToolResults(content.results);
    }
    this.rebuild();
  }

  /** True when `uuid`'s content is not yet on screen, claiming it; an
   *  absent uuid has nothing to claim and always renders. */
  private firstRender(uuid: UUID | undefined): boolean {
    if (uuid === undefined) {
      return true;
    }
    if (this.renderedUuids.has(uuid)) {
      return false;
    }
    this.renderedUuids.add(uuid);
    return true;
  }

  /** Drop a stream's component and top-level item at the response's end.
   *  The banners the item held back resolve once it is gone (`TranscriptItems`:
   *  the pending part never starts with an unkeyed item). */
  private discardStream(key: string, stream: StreamingComponent): void {
    this.streaming.delete(key);
    const componentIndex = this.assistantComponents.indexOf(stream.component);
    if (componentIndex !== -1) {
      this.assistantComponents.splice(componentIndex, 1);
    }
    if (stream.item !== undefined) {
      this.items.removePending(stream.item);
    }
    this.rebuild();
  }

  /** cwd for header path abbreviation; InteractiveMode feeds it from
   *  AgentState.cwd, appendEntry from entry.cwd. */
  setCwd(cwd: string | undefined): void {
    this.cwd = cwd;
  }

  setToolsExpanded(expanded: boolean): void {
    this.transcriptToggles = {
      ...this.transcriptToggles,
      toolsExpanded: expanded,
    };
    this.applyToolLevels();
    this.applyAttachmentLevels();
    const turnExpansionLevels = userTurnExpansionLevels(
      this.presentationPolicy,
      this.transcriptToggles,
    );
    for (const item of [...this.items.resolved, ...this.items.pending]) {
      if (item.kind === "userTurn") {
        item.component.setExpansionLevels(turnExpansionLevels);
      }
    }
    this.rebuild();
  }

  setCompactSummaryExpanded(expanded: boolean): void {
    this.transcriptToggles = {
      ...this.transcriptToggles,
      compactSummaryExpanded: expanded,
    };
    const level = transcriptLevel(
      { kind: "compactSummary" },
      this.presentationPolicy,
      this.transcriptToggles,
    );
    for (const component of this.compactSummaries) {
      component.setExpansionLevel(level);
    }
    this.rebuild();
  }

  setShowThinking(show: boolean): void {
    this.transcriptToggles = { ...this.transcriptToggles, showThinking: show };
    const expansionLevels = assistantExpansionLevels(
      this.presentationPolicy,
      this.transcriptToggles,
    );
    for (const component of this.assistantComponents) {
      component.setExpansionLevels(expansionLevels);
    }
    this.applyToolLevels(); // read-only tools coalesce only with thinking hidden
    this.applyAttachmentLevels();
    this.rebuild();
  }

  private toolLevel(tool: ToolExecutionComponent): ExpansionLevel {
    return transcriptLevel(
      { kind: "tool", name: tool.call.name },
      this.presentationPolicy,
      this.transcriptToggles,
    );
  }

  private attachmentLevel(element: Element): ExpansionLevel {
    return elementLevel(element, (elementKind) =>
      transcriptLevel(
        elementKind,
        this.presentationPolicy,
        this.transcriptToggles,
      ),
    );
  }

  private applyToolLevels(): void {
    for (const tool of this.toolComponents.values()) {
      tool.setExpansionLevel(this.toolLevel(tool));
    }
  }

  private applyAttachmentLevels(): void {
    for (const item of [...this.items.resolved, ...this.items.pending]) {
      if (item.kind === "attachment") {
        item.component.setExpansionLevel(
          this.attachmentLevel(item.component.element),
        );
      }
    }
  }

  /** A notice in transcript order (also the caller's banner surface, so
   *  banners survive rebuilds). Keyed by `uuid` when the banner renders an
   *  event, so `resolve(uuid)` moves it; unkeyed it resolves with whatever
   *  precedes it. */
  addBanner(banner: Banner, uuid?: UUID): void {
    this.addPlain(bannerComponent(banner), uuid, "pending");
  }

  private addPlain(
    component: Component,
    uuid: UUID | undefined,
    part: ItemPart,
  ): void {
    this.addItem({ kind: "plain", uuid, component }, part);
  }

  private addItem(item: TranscriptItem, part: ItemPart): void {
    this.items.insert(item, part);
    this.rebuild();
  }

  private newAssistantComponent(
    rendered: RenderAssistant | undefined,
  ): AssistantMessageComponent {
    const component = new AssistantMessageComponent(
      rendered,
      assistantExpansionLevels(this.presentationPolicy, this.transcriptToggles),
    );
    this.assistantComponents.push(component);
    return component;
  }

  /** Add an assistant component as a top-level item (returned) or nested
   *  under the owning subagent tool (undefined); ahead of `stream`'s
   *  component when given. */
  private attachAssistant(
    component: AssistantMessageComponent,
    parentToolUseId: string | null,
    uuid: UUID | undefined,
    part: ItemPart,
    stream: StreamingComponent | undefined,
  ): AssistantItem | undefined {
    const parent = this.parentTool(parentToolUseId);
    if (parent !== undefined) {
      if (stream === undefined) {
        parent.addSubagentChild(component);
      } else {
        parent.addSubagentChildBefore(component, stream.component);
      }
      return undefined;
    }
    const item: AssistantItem = { kind: "assistant", uuid, component };
    this.items.insert(item, part, stream?.item);
    this.rebuild();
    return item;
  }

  private parentTool(
    parentToolUseId: string | null,
  ): ToolExecutionComponent | undefined {
    return parentToolUseId === null
      ? undefined
      : this.toolComponents.get(parentToolUseId);
  }

  /** Rebuild the container's children from the item list, replacing each
   *  run of items with clauses by its coalesced line. The pending boundary
   *  ends a run: it is drawn even with nothing pending ("all resolved" is
   *  itself information). */
  private rebuild(): void {
    if (this.rebuildDeferred) {
      return;
    }
    this.container.clear();
    // TODO(presentation policy stage 5): the toggles become policy edits
    // and choose the hint.
    const { toolsExpanded } = this.transcriptToggles;
    const hint = (): string | undefined =>
      toolsExpanded
        ? keyHint("app.thinking.toggle", "to show")
        : keyHint("app.tools.expand", "to expand");
    const addPart = (part: readonly TranscriptItem[]): void => {
      for (const segment of runSegments(part, itemClauses)) {
        switch (segment.kind) {
          case "run":
            this.container.addChild(coalescedLineComponent(segment.run, hint));
            break;
          case "item":
            this.container.addChild(segment.item.component);
            break;
        }
      }
    };
    addPart(this.items.resolved);
    if (this.pendingBoundary !== undefined) {
      this.container.addChild(this.pendingBoundary);
    }
    addPart(this.items.pending);
  }
}
