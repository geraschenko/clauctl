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
 * the partial (`MessageStreams`); `message_stop` drops the stream. `itemsByUuid` lets a resolved entry re-render its frame's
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
 * The container's child is rebuilt from the items on every change (once
 * per `batch`), because runs of coalesced items fold into single lines
 * ("Thought for 120 tokens, read 2 files (ctrl+o to expand)") that form
 * and disband as items arrive and the toggles change their levels.
 * Grouping walks every item, so it happens at rebuild, never per render;
 * a session load rebuilding per append would be quadratic, hence `batch`.
 */

import type { PresentationPolicy } from "../../view/presentation-policy/index.ts";
import type { UUID } from "node:crypto";
import { type Component, Container } from "@earendil-works/pi-tui";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { HookOutput } from "../../core/session/hook-output.ts";
import { AssistantMessageComponent } from "../components/assistant-message.ts";
import { PendingBoundaryComponent } from "../components/pending-boundary.ts";
import { ToolExecutionComponent } from "../components/tool-execution.ts";
import { isOutputPart, UserTurnComponent } from "../components/user-turn.ts";
import {
  attachmentElement,
  type Element,
  type UserTurnPart,
  entryContent,
  type EntryContent,
  type AssistantElement,
  type ToolElement,
  type ToolResult,
} from "../../view/element/index.ts";
import {
  type ElementKind,
  elementLevel,
  type ExpansionLevel,
  outputText,
} from "../../view/element-view/index.ts";
import { bannerComponent, type Banner } from "./banner.ts";
import { spacedComponent } from "../components/spacing.ts";
import { CompactSummaryComponent, compactBanner } from "./compact-summary.ts";
import { keyHint } from "../keybindings.ts";
import { AttachmentComponent } from "../components/attachment.ts";
import { type MessageStream, MessageStreams } from "./message-streams.ts";
import { systemBanner } from "./system-banner.ts";
import { TranscriptElements } from "./transcript-elements.ts";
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
  transcriptLevel,
  transcriptShows,
  userTurnExpansionLevels,
  type TranscriptToggles,
} from "./transcript-levels.ts";

export class Transcript {
  private readonly container: Container;
  /** The components on screen and where each sits (top-level part or
   *  under its subagent tool): the order the transcript draws. */
  private readonly transcriptItems: TranscriptItems;
  /** Frames and entries as element data, and what that data needs from
   *  outside one frame: the cwd and each entry's timestamp, for thinking
   *  seconds. It knows nothing of components. */
  private readonly transcriptElements = new TranscriptElements();
  /** The API messages still streaming, each folding its events into the
   *  component of its item until `message_stop`. */
  private readonly messageStreams = new MessageStreams((streamingMessage) =>
    this.transcriptElements.streamElements(streamingMessage),
  );
  /** Every assistant component, for the toggles' `levelOf`. */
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
  private transcriptToggles: TranscriptToggles = {
    toolsExpanded: false,
    showThinking: false,
    compactSummaryExpanded: false,
  };
  private readonly compactSummaries: CompactSummaryComponent[] = [];
  /** The last boundary frame's anchor, until the next top-level user
   *  frame (see file comment). */
  private expectedSummaryUuid: UUID | undefined;
  /** Set inside `batch`: changes skip their rebuild, `batch` does one. */
  private rebuildDeferred = false;

  private readonly presentationPolicy: PresentationPolicy;
  /** `transcriptLevelOf()`, rebuilt with each toggle. */
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;

  constructor(
    container: Container,
    presentationPolicy: PresentationPolicy,
    showResolvedBoundary = false,
  ) {
    this.container = container;
    this.presentationPolicy = presentationPolicy;
    this.levelOf = this.transcriptLevelOf();
    this.transcriptItems = new TranscriptItems(
      () => this.hint(),
      showResolvedBoundary ? new PendingBoundaryComponent() : undefined,
    );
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
   *  a rebuild walks every item, so a history replay rebuilding per append
   *  is quadratic. The container's children are stale until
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
      case "assistant": {
        const frame = messageAssistantFrame(message);
        this.appendAssistant(
          frame,
          part,
          this.transcriptElements.pendingFrameElements(frame),
        );
        break;
      }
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
    switch (message.event.type) {
      case "message_start": {
        const item = this.attachAssistant(
          this.newAssistantComponent([]),
          message.parent_tool_use_id,
          undefined, // uuid
          part,
          undefined, // stream
        );
        this.messageStreams.open(
          message.parent_tool_use_id,
          message.event.message,
          item,
        );
        return;
      }
      case "message_stop": {
        const stream = this.messageStreams.close(message.parent_tool_use_id);
        if (stream !== undefined) {
          this.discardStream(stream);
        }
        return;
      }
      case "message_delta":
      case "content_block_start":
      case "content_block_delta":
      case "content_block_stop":
        if (
          this.messageStreams.fold(message.parent_tool_use_id, message.event)
        ) {
          this.rebuild();
        }
    }
  }

  private appendAssistant(
    frame: AssistantFrame,
    part: ItemPart,
    elements: readonly AssistantElement[],
  ): void {
    const ownStream = this.messageStreams.finalizeBlock(frame);
    const isTopLevel = frame.parentToolUseId === null;
    if (isTopLevel && this.renderedUuids.has(frame.uuid)) {
      return; // the entry rendered this message
    }
    if (isTopLevel) {
      this.transcriptElements.stamp(frame.timestampMs);
    }
    // A top-level item is keyed by the message; a stream's item never is.
    const uuid = isTopLevel ? frame.uuid : undefined;
    const item = this.attachAssistant(
      this.newAssistantComponent(elements),
      frame.parentToolUseId,
      uuid,
      part,
      ownStream,
    );
    if (isTopLevel) {
      this.renderedUuids.add(frame.uuid);
      this.itemsByUuid.set(frame.uuid, item);
    }
    for (const element of elements) {
      if (element.kind === "tool") {
        this.attachToolCall(
          element,
          frame.parentToolUseId,
          uuid,
          part,
          ownStream,
        );
      }
    }
    this.rebuild();
  }

  private attachToolCall(
    toolElement: ToolElement,
    parentToolUseId: string | null,
    uuid: UUID | undefined,
    part: ItemPart,
    stream: MessageStream | undefined,
  ): void {
    const tool = new ToolExecutionComponent(toolElement, this.levelOf);
    const item: ToolItem = { kind: "tool", uuid, component: tool };
    this.transcriptItems.insert(item, parentToolUseId, part, stream?.item);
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
      this.transcriptElements.stamp(frame.timestampMs);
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
      this.transcriptElements.stamp(frame.timestampMs);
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
    this.transcriptItems.clear();
    this.messageStreams.clear();
    this.assistantComponents.length = 0;
    this.compactSummaries.length = 0;
    this.renderedUuids.clear();
    this.itemsByUuid.clear();
    this.expectedSummaryUuid = undefined;
    this.transcriptElements.clear();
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
          [{ kind: "slashCommandOutput", text: message.content }],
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
    preTokens: number | undefined,
    postTokens: number | undefined,
    uuid: UUID | undefined,
    part: ItemPart,
  ): void {
    if (this.firstRender(uuid)) {
      this.addPlain(
        spacedComponent(
          bannerComponent({ text: compactBanner(preTokens, postTokens) }),
        ),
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
        this.addPlain(
          spacedComponent(bannerComponent({ text: marker })),
          key,
          part,
        );
      }
    } else if (parts.length > 0 && this.firstRender(key)) {
      this.addUserTurn(parts, textKind, key, part, outputTarget);
    }
  }

  /** Tool results onto their tool components (unknown toolCallId →
   *  dropped). */
  private applyToolResults(results: readonly ToolResult[]): void {
    for (const result of results) {
      this.transcriptItems.tool(result.toolUseId)?.updateResult(result);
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
      const outputParts = parts
        .filter(isOutputPart)
        .filter((outputPart) => outputText(outputPart) !== undefined);
      if (outputParts.length === 0) {
        return;
      }
      if (outputTarget?.component.attachOutput(outputParts) === true) {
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
    const last = this.transcriptItems
      .topLevelItems()
      .findLast((item) => item.kind !== "attachment");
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
   * File-side:
   * the items land in the resolved part, so the caller delivers an entry
   * only once its uuid resolved (`resolve`, the history rebuild).
   */
  appendEntry(entry: SessionEntry): void {
    this.transcriptElements.trackEntry(entry);
    if (!transcriptShows(entry)) {
      return;
    }
    const part = "resolved";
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
          (id) => this.transcriptItems.tool(id)?.call,
        );
        if (
          element.kind === "hookOutput" &&
          element.hookOutput.detail.kind === "context"
        ) {
          this.attachHookContext(element.hookOutput, entry.uuid);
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
          this.appendAssistant(
            frame,
            part,
            this.transcriptElements.entryFrameElements(
              frame.betaMessage,
              entry,
            ),
          );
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
    uuid: UUID | undefined,
  ): void {
    const tool = this.transcriptItems.tool(hookOutput.toolUseId);
    if (tool !== undefined && this.firstRender(uuid)) {
      tool.addHookOutput(hookOutput);
      this.rebuild();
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
    this.transcriptItems.resolveThrough(uuid);
    if (entry !== undefined) {
      this.transcriptElements.trackEntry(entry);
    }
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
    const content = entryContent(entry);
    if (item.kind === "userTurn") {
      this.replaceUserTurn(item, content);
    } else if (content.kind === "assistant") {
      // An assistant frame carries `stop_reason: null`; its entry the
      // final value.
      const elements = this.transcriptElements.entryFrameElements(
        content.betaMessage,
        entry,
      );
      item.component.updateContent(elements);
      for (const element of elements) {
        if (element.kind === "tool" && element.apiMessageFacts !== undefined) {
          this.transcriptItems
            .tool(element.toolCallId)
            ?.updateApiMessageFacts(element.apiMessageFacts);
        }
      }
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

  /** Drop a closed stream's component and item. The banners the item
   *  held back resolve once it is gone (`TranscriptItems`: the pending
   *  part never starts with an unkeyed item). */
  private discardStream(stream: MessageStream): void {
    const componentIndex = this.assistantComponents.indexOf(stream.component);
    if (componentIndex !== -1) {
      this.assistantComponents.splice(componentIndex, 1);
    }
    this.transcriptItems.remove(stream.item);
    this.rebuild();
  }

  /** cwd for header path abbreviation; InteractiveMode feeds it from
   *  AgentState.cwd, appendEntry from entry.cwd. */
  setCwd(cwd: string | undefined): void {
    this.transcriptElements.setCwd(cwd);
  }

  setToolsExpanded(expanded: boolean): void {
    this.transcriptToggles = {
      ...this.transcriptToggles,
      toolsExpanded: expanded,
    };
    this.applyLevelOf();
    this.applyAttachmentLevels();
    const turnExpansionLevels = userTurnExpansionLevels(
      this.presentationPolicy,
      this.transcriptToggles,
    );
    for (const item of this.transcriptItems.topLevelItems()) {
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
    this.applyLevelOf();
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
    this.applyLevelOf(); // read-only tools coalesce only with thinking hidden
    this.applyAttachmentLevels();
    this.rebuild();
  }

  /** The level of each element kind under the policy and toggles: one
   *  closure per toggle state, so components' caches key on its identity. */
  private transcriptLevelOf(): (elementKind: ElementKind) => ExpansionLevel {
    const { presentationPolicy, transcriptToggles } = this;
    return (elementKind) =>
      transcriptLevel(elementKind, presentationPolicy, transcriptToggles);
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

  /** The toggles' new `levelOf`, handed to every assistant and tool
   *  component. */
  private applyLevelOf(): void {
    this.levelOf = this.transcriptLevelOf();
    for (const component of this.assistantComponents) {
      component.setLevelOf(this.levelOf);
    }
    for (const tool of this.transcriptItems.tools()) {
      tool.setLevelOf(this.levelOf);
    }
  }

  private applyAttachmentLevels(): void {
    for (const item of this.transcriptItems.topLevelItems()) {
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
    this.addPlain(spacedComponent(bannerComponent(banner)), uuid, "pending");
  }

  private addPlain(
    component: Component,
    uuid: UUID | undefined,
    part: ItemPart,
  ): void {
    this.addItem({ kind: "plain", uuid, component }, part);
  }

  private addItem(item: TranscriptItem, part: ItemPart): void {
    this.transcriptItems.insert(item, null, part);
    this.rebuild();
  }

  private newAssistantComponent(
    elements: readonly AssistantElement[],
  ): AssistantMessageComponent {
    const component = new AssistantMessageComponent(elements, this.levelOf);
    this.assistantComponents.push(component);
    return component;
  }

  /** Add an assistant component as an item, top-level or nested under
   *  its subagent tool; ahead of `stream`'s item when given. */
  private attachAssistant(
    component: AssistantMessageComponent,
    parentToolUseId: string | null,
    uuid: UUID | undefined,
    part: ItemPart,
    stream: MessageStream | undefined,
  ): AssistantItem {
    const item: AssistantItem = { kind: "assistant", uuid, component };
    this.transcriptItems.insert(item, parentToolUseId, part, stream?.item);
    this.rebuild();
    return item;
  }

  /** A coalesced run's expand hint, for the current toggles. */
  private hint(): string | undefined {
    // TODO: the toggles become presentation-policy edits, which choose the
    // hint.
    return this.transcriptToggles.toolsExpanded
      ? keyHint("app.thinking.toggle", "to show")
      : keyHint("app.tools.expand", "to expand");
  }

  /** The container's child anew from the items (`TranscriptItems.component`),
   *  unless inside `batch`. */
  private rebuild(): void {
    if (this.rebuildDeferred) {
      return;
    }
    this.container.clear();
    this.container.addChild(this.transcriptItems.component());
  }
}
