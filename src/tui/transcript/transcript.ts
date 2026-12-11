/**
 * Transcript: the single source of truth for transcript content.
 * Live attach (interactive-mode/interactive-mode.ts) and render-from-file
 * (scripts/tui-parity/render-session.ts) both render through this class, so
 * the two paths cannot drift. It owns the transcript components — streaming
 * fold, tool components, user/assistant blocks, banners — while the caller
 * keeps everything that is not transcript content: pending/status/queue
 * areas and autocomplete side effects.
 *
 * Each uuid's visible content renders once (`renderedNodeIds`), whichever
 * side delivers it first — the query stream's frame or the session file's
 * entry; the loser still does its non-content work (a `user` frame resolves
 * tool results, an `assistant` frame takes its block out of the stream it
 * owns). Streams are owned by API `message.id`, not transcript uuid: the
 * two sides are delayed independently, so the stream open at a key need
 * not belong to the message arriving. A stream renders a whole response's
 * partials; the CLI files each content block as its own `assistant`
 * message, which renders as its own item ahead of the stream and leaves
 * the partial (`MessageStreams`); `message_stop` drops the stream. `itemsByNodeId` lets a resolved entry re-render its frame's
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

import { asEntryId, type EntryId, type NodeId } from "../../core/ids.ts";
import type { PresentationPolicy } from "../../view/presentation-policy/index.ts";
import { type Component, Container } from "@earendil-works/pi-tui";
import type { SessionEntry } from "../../core/session/file.ts";
import { AssistantMessageComponent } from "../components/assistant-message.ts";
import { ElementComponent } from "../components/element.ts";
import { PendingBoundaryComponent } from "../components/pending-boundary.ts";
import { ToolExecutionComponent } from "../components/tool-execution.ts";
import {
  commandOutputElements,
  UserTurnComponent,
} from "../components/user-turn.ts";
import {
  type AssistantElement,
  entryApiMessage,
  isAssistantElement,
  type Element,
  type NoticeElement,
  sdkFrameNotices,
  type ToolElement,
  TranscriptElements,
  type UserTurnPartElement,
  withoutBlankText,
} from "../../view/element/index.ts";
import {
  type PendingAtSeedResolvedNode,
  resolvedNodeEntry,
  type SubscriptionResolvedNode,
} from "../../core/resolution-buffer/index.ts";
import { suppressNoResponse } from "./suppress-no-response.ts";
import type {
  ElementKind,
  ExpansionLevel,
} from "../../view/element-view/index.ts";
import { timestampMs } from "../../core/session/record-time.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { bannerComponent, type Banner } from "./banner.ts";
import { spacedComponent } from "../components/spacing.ts";
import { keyHint } from "../keybindings.ts";
import { type MessageStream, MessageStreams } from "./message-streams.ts";
import { FrameElements } from "./frame-elements.ts";
import {
  type AssistantNode,
  assistantNodeOfFrame,
  userNodeOfFrame,
  type UserNode,
} from "./transcript-nodes.ts";
import { TranscriptItems, type ItemPart } from "./transcript-items.ts";
import {
  type AssistantItem,
  type ElementItem,
  type ToolItem,
  type TranscriptItem,
  type UserTurnItem,
} from "./transcript-item.ts";
import {
  transcriptLevel,
  transcriptShows,
  type TranscriptToggles,
} from "./transcript-levels.ts";
import { entryOwnerNode, type SdkFrame } from "../../core/protocol/index.ts";

/** The fields `placeElements` keys and stamps by, from a frame or an
 *  entry. */
interface PlacedNode {
  readonly nodeId: NodeId | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  /** An assistant message's API message id, which owns its stream
   *  (`MessageStreams.finalizeBlock`); undefined for any other message. */
  readonly messageId: string | undefined;
}

/** A resolved entry recorded by `Transcript.pushEntry`, with what the
 *  transcript draws for it. */
interface PushedEntry {
  readonly entry: SessionEntry;
  /** `NodeElements.notices`. */
  readonly notices: readonly NoticeElement[];
  /** The entry's elements that the transcript draws. A "No response
   *  requested." message and blank text are left out, as they are from a
   *  frame. */
  readonly elements: readonly Element[];
}

export class Transcript {
  private readonly container: Container;
  /** The components on screen and where each sits (top-level part or
   *  under its subagent tool): the order the transcript draws. */
  private readonly transcriptItems: TranscriptItems;
  /** Frames and entries as element data, and what that data needs from
   *  outside one frame: the cwd and each entry's timestamp, for thinking
   *  seconds. It knows nothing of components. */
  private readonly frameElements = new FrameElements();
  /** The resolved part's elements: each entry's, with the notices between
   *  them. */
  private transcriptElements = new TranscriptElements((toolCallId) =>
    this.callOf(toolCallId),
  );
  /** The API messages still streaming, each folding its events into the
   *  component of its item until `message_stop`. */
  private readonly messageStreams = new MessageStreams((streamingMessage) =>
    this.frameElements.streamElements(streamingMessage),
  );
  /** Every assistant component, for the toggles' `levelOf`. */
  private readonly assistantComponents: AssistantMessageComponent[] = [];
  /** Uuids whose visible content is on screen: a top-level item, output
   *  attached under its command, or a hook output under its tool. A
   *  prompt's entry keys the run's last member; a steer's attachment keys
   *  its `source_uuid`. */
  private readonly renderedNodeIds = new Set<NodeId>();
  /** Replacement lookup for `replaceItem` and the parent lookup of a
   *  command-output entry (`parentUserTurnItem`), whose command may have
   *  resolved long before — hence a map over both parts, kept for the
   *  conversation's lifetime. */
  private readonly itemsByNodeId = new Map<
    NodeId,
    AssistantItem | UserTurnItem
  >();
  /** The owner node of each resolved entry stored under another uuid
   *  than its prompt's (`entryOwnerNode`), by the entry's own uuid. */
  private readonly ownerNodeByEntryId = new Map<EntryId, NodeId>();
  private transcriptToggles: TranscriptToggles = {
    toolsExpanded: false,
    showThinking: false,
    compactSummaryExpanded: false,
  };
  /** The last boundary frame's anchor, until the next top-level user
   *  frame (see file comment). */
  private expectedSummaryNodeId: NodeId | undefined;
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
   * Fold one frame into transcript components: stream events drive the
   * streaming component; a finalized assistant message replaces the stream
   * it owns (API message id) or renders whole; a user message renders as
   * the compact summary its boundary frame announced, else its turn (prompt
   * text, slash command) unless the CLI marked it a replay (command
   * output), then resolves tool results (an unknown toolCallId's result
   * is its own item; parent_tool_use_id-routed content renders nested
   * under the owning component). The CLI never echoes a prompt; the daemon's dequeue echo
   * is that message. Query-side: the items land in the pending part.
   */
  append(frame: SdkFrame): void {
    this.appendFrame(frame, "pending");
  }

  /** Run `changes` with one rebuild at the end instead of one per change:
   *  a rebuild walks every item, so rendering a display path with a rebuild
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
   *  frame, the resolved part for an entry's (`resolve`,
   *  `appendResolvedEntry`). */
  private appendFrame(frame: SdkFrame, part: ItemPart): void {
    switch (frame.type) {
      case "stream_event":
        this.appendStreamEvent(frame, part);
        break;
      case "assistant": {
        const assistantNode = assistantNodeOfFrame(frame);
        // Its thinking counts from the previous stamp, so its elements
        // come before its own stamp (`placeElements`).
        const elements = this.frameElements.pendingFrameElements(
          frame.message,
          assistantNode,
        );
        this.placeElements(assistantNode, elements, part, undefined);
        break;
      }
      case "user":
        this.appendUserFrame(frame, part);
        break;
      case "conversation_reset":
        this.reset();
        this.addNotices(sdkFrameNotices(frame), undefined);
        break;
      case "system":
        this.appendSystem(frame, part);
        break;
      case "result":
        this.addNotices(sdkFrameNotices(frame), asEntryId(frame.uuid));
        break;
      // Bookkeeping that carries no transcript content; user-facing text
      // arrives as one of the messages handled above.
      case "tool_progress":
      case "auth_status":
      case "tool_use_summary":
      case "rate_limit_event":
      case "prompt_suggestion":
      case "command_lifecycle":
        break;
    }
  }

  private appendStreamEvent(
    frame: Extract<SdkFrame, { type: "stream_event" }>,
    part: ItemPart,
  ): void {
    switch (frame.event.type) {
      case "message_start": {
        const item = this.attachAssistant(
          this.newAssistantComponent([]),
          frame.parent_tool_use_id,
          undefined, // uuid
          part,
          undefined, // stream
        );
        this.messageStreams.open(
          frame.parent_tool_use_id,
          frame.event.message,
          item,
        );
        return;
      }
      case "message_stop": {
        const stream = this.messageStreams.close(frame.parent_tool_use_id);
        if (stream !== undefined) {
          this.discardStream(stream);
        }
        return;
      }
      case "message_delta":
      case "content_block_start":
      case "content_block_delta":
      case "content_block_stop":
        if (this.messageStreams.fold(frame.parent_tool_use_id, frame.event)) {
          this.rebuild();
        }
    }
  }

  private appendAssistant(
    assistantNode: AssistantNode,
    part: ItemPart,
    elements: readonly AssistantElement[],
  ): void {
    const ownStream = this.messageStreams.finalizeBlock(assistantNode);
    const isTopLevel = assistantNode.parentToolUseId === null;
    if (isTopLevel && this.renderedNodeIds.has(assistantNode.nodeId)) {
      return; // the entry rendered this message
    }
    // A top-level item is keyed by the message; a stream's item never is.
    const nodeId = isTopLevel ? assistantNode.nodeId : undefined;
    const item = this.attachAssistant(
      this.newAssistantComponent(elements),
      assistantNode.parentToolUseId,
      nodeId,
      part,
      ownStream,
    );
    if (isTopLevel) {
      this.renderedNodeIds.add(assistantNode.nodeId);
      this.itemsByNodeId.set(assistantNode.nodeId, item);
    }
    for (const element of elements) {
      if (element.kind === "tool") {
        this.attachToolCall(
          element,
          assistantNode.parentToolUseId,
          nodeId,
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
    nodeId: NodeId | undefined,
    part: ItemPart,
    stream: MessageStream | undefined,
  ): void {
    const tool = new ToolExecutionComponent(toolElement, this.levelOf);
    const item: ToolItem = { kind: "tool", nodeId, component: tool };
    this.transcriptItems.insert(item, parentToolUseId, part, stream?.item);
  }

  /** A top-level user frame is the compact summary its boundary frame
   *  announced, else a turn unless the CLI marked it a replay. */
  private appendUserFrame(
    frame: Extract<SdkFrame, { type: "user" }>,
    part: ItemPart,
  ): void {
    const userNode = userNodeOfFrame(frame, this.callOf);
    const expectedSummaryNodeId = this.expectedSummaryNodeId;
    if (userNode.parentToolUseId !== null) {
      this.appendUser(userNode, part);
      return;
    }
    this.expectedSummaryNodeId = undefined;
    if (
      userNode.nodeId !== undefined &&
      userNode.nodeId === expectedSummaryNodeId
    ) {
      // The summary's user message carries its text as a plain string.
      const text = frame.message.content;
      this.placeElements(
        { ...userNode, messageId: undefined },
        typeof text === "string" ? [{ kind: "compactSummary", text }] : [],
        part,
        undefined,
      );
      return;
    }
    this.appendUser(userNode, part);
  }

  /** A query user frame has no output target: its command output stands
   *  alone until its entry resolves (`moveOutputUnderCommand`). A
   *  subagent's user frames (its task prompt) are not this conversation's
   *  turns; only their tool results land here. */
  private appendUser(userNode: UserNode, part: ItemPart): void {
    this.placeElements(
      { ...userNode, messageId: undefined },
      userNode.parentToolUseId === null
        ? userNode.elements
        : userNode.elements.filter((element) => element.kind === "toolResult"),
      part,
      undefined,
    );
  }

  /** Forget the old conversation: it is no longer this surface's
   *  transcript. */
  private reset(): void {
    this.transcriptItems.clear();
    this.messageStreams.clear();
    this.assistantComponents.length = 0;
    this.renderedNodeIds.clear();
    this.itemsByNodeId.clear();
    this.ownerNodeByEntryId.clear();
    this.expectedSummaryNodeId = undefined;
    this.frameElements.clear();
    this.transcriptElements = new TranscriptElements((toolCallId) =>
      this.callOf(toolCallId),
    );
  }

  private appendSystem(
    frame: Extract<SdkFrame, { type: "system" }>,
    part: ItemPart,
  ): void {
    // init and status carry only state, which the caller's fold covers;
    // they render nothing. commands_changed is a caller side effect.
    // Other subtypes (session_state_changed, hook and task lifecycle, …)
    // are operational chatter with no transcript content.
    const placedNode: PlacedNode = {
      nodeId: asEntryId(frame.uuid),
      parentToolUseId: null,
      timestampMs: undefined,
      messageId: undefined,
    };
    if (frame.subtype === "local_command_output") {
      // A local slash command's output: the CLI's own rendering
      // (embedded ANSI passes through the ⤷ block). It joins its command once its entry
      // resolves (`moveOutputUnderCommand`).
      this.placeElements(
        placedNode,
        [
          {
            kind: "userTurnPart",
            part: { kind: "slashCommandOutput", text: frame.content },
            textKind: "injected",
          },
        ],
        part,
        undefined,
      );
    } else if (frame.subtype === "compact_boundary") {
      const anchorUuid = asEntryId(
        frame.compact_metadata.preserved_messages?.anchor_uuid,
      );
      this.expectedSummaryNodeId =
        anchorUuid === frame.uuid ? undefined : anchorUuid;
      this.placeElements(
        placedNode,
        [
          {
            kind: "compactBoundary",
            trigger: frame.compact_metadata.trigger,
            preTokens: frame.compact_metadata.pre_tokens,
            postTokens: frame.compact_metadata.post_tokens,
          },
        ],
        part,
        undefined,
      );
    } else {
      this.addNotices(sdkFrameNotices(frame), asEntryId(frame.uuid));
    }
  }

  /**
   * Turns one message's elements (a query frame's or an entry's) into
   * transcript items, routing each by kind:
   * - thinking, assistantText, tool: one assistant item (`appendAssistant`),
   *   which adds a tool item per tool;
   * - userTurnPart: one user-turn item, or, when all are a command's
   *   output, under `outputTarget`'s command when it takes them;
   * - toolResult: onto its tool item; with none, its own item;
   * - hookOutput: onto its call's tool item; with none, its own item;
   * - every other kind: its own `ElementItem`.
   * The uuid check (`renderedNodeIds`) is made once, before placing, and
   * gates only what would appear twice: new items and attached output.
   * Results onto known tools always apply (an entry carries results its
   * frame lacked). The uuid is claimed when anything is added or
   * attached. A top-level message stamps its time, after its elements
   * were built (a pending frame's thinking counts to it).
   */
  private placeElements(
    placedNode: PlacedNode,
    elements: readonly Element[],
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): void {
    const { nodeId, parentToolUseId, messageId } = placedNode;
    const isTopLevel = parentToolUseId === null;
    const isFirstArrival =
      nodeId === undefined || !this.renderedNodeIds.has(nodeId);
    // A top-level item is keyed by the message; a nested one never is.
    const itemNodeId = isTopLevel ? nodeId : undefined;
    const assistantElements: AssistantElement[] = [];
    const partElements: UserTurnPartElement[] = [];
    const ownElements: Element[] = [];
    let isClaimed = false;
    for (const element of elements) {
      switch (element.kind) {
        case "thinking":
        case "assistantText":
        case "tool":
          assistantElements.push(element);
          break;
        case "userTurnPart":
          partElements.push(element);
          break;
        case "toolResult": {
          const tool = this.transcriptItems.tool(element.result.toolUseId);
          if (tool !== undefined) {
            tool.updateResult(element.result);
          } else {
            ownElements.push(element);
          }
          break;
        }
        case "hookOutput": {
          // Only a call hook event's output has a call (CALL_HOOK_EVENTS,
          // kept by tests/sdk/hook-events/timeline.ts), and only a seen
          // call has a tool item.
          const tool =
            element.call === undefined
              ? undefined
              : this.transcriptItems.tool(element.hookOutput.toolUseId);
          if (tool === undefined) {
            ownElements.push(element);
          } else if (isFirstArrival) {
            tool.addHookOutput(element.hookOutput);
            isClaimed = true;
          }
          break;
        }
        case "interruptMarker":
        case "attachment":
        case "compactBoundary":
        case "compactSummary":
        case "other":
        case "control":
        case "notice":
          ownElements.push(element);
          break;
      }
    }
    if (isTopLevel) {
      this.frameElements.stamp(placedNode.timestampMs);
    }
    // An assistant message goes to appendAssistant even with no elements
    // left (all suppressed): its block must still leave its stream.
    if (nodeId !== undefined && messageId !== undefined) {
      this.appendAssistant(
        {
          nodeId,
          parentToolUseId,
          timestampMs: placedNode.timestampMs,
          messageId,
        },
        part,
        assistantElements,
      );
    }
    if (isFirstArrival) {
      isClaimed =
        this.placeUserTurn(partElements, itemNodeId, part, outputTarget) ||
        isClaimed;
      for (const element of ownElements) {
        const item: ElementItem = {
          kind: "element",
          nodeId: itemNodeId,
          component: new ElementComponent(element, this.levelOf),
        };
        this.transcriptItems.insert(item, parentToolUseId, part);
        isClaimed = true;
      }
    }
    if (isClaimed && nodeId !== undefined) {
      this.renderedNodeIds.add(nodeId);
    }
    this.rebuild();
  }

  /** One user-turn item for `partElements`; parts that are all a
   *  command's output go under `outputTarget`'s command when it takes
   *  them, else stand alone. False when it placed nothing. */
  private placeUserTurn(
    partElements: readonly UserTurnPartElement[],
    nodeId: NodeId | undefined,
    part: ItemPart,
    outputTarget: UserTurnItem | undefined,
  ): boolean {
    if (partElements.length === 0) {
      return false;
    }
    const outputElements = commandOutputElements(partElements);
    if (outputElements !== undefined) {
      if (outputElements.length === 0) {
        return false;
      }
      if (outputTarget?.component.attachOutput(outputElements) === true) {
        return true;
      }
    }
    const item: UserTurnItem = {
      kind: "userTurn",
      nodeId,
      component: new UserTurnComponent(partElements, this.levelOf),
    };
    this.transcriptItems.insert(item, null, part);
    if (nodeId !== undefined) {
      this.itemsByNodeId.set(nodeId, item);
    }
    return true;
  }

  /** The output target of an entry: the user turn its `parentUuid` names
   *  (the command it answers, tests/sdk/slash-command-output.test.ts),
   *  wherever that item now is. A refused command's line is keyed by its
   *  prompt's uuid while its output names the line's own
   *  (tests/sdk/refused-slash-command.test.ts). */
  private parentUserTurnItem(entry: SessionEntry): UserTurnItem | undefined {
    const parent =
      entry.parentUuid === undefined || entry.parentUuid === null
        ? undefined
        : this.itemsByNodeId.get(
            this.ownerNodeByEntryId.get(entry.parentUuid) ?? entry.parentUuid,
          );
    return parent?.kind === "userTurn" ? parent : undefined;
  }

  /** A tool item's call, for elements built outside a tool. */
  private readonly callOf = (toolCallId: string): ToolCall | undefined =>
    this.transcriptItems.tool(toolCallId)?.call;

  /**
   * Render one resolved session entry as `append` renders its query
   * message, through `placeElements`: a hook output under the tool it
   * names, a command's output under the command its `parentUuid` names; a
   * an entry that records a prompt under a uuid of its own is keyed by the
   * prompt's uuid (`entryOwnerNode`). The entry never pended here: its items
   * go to the end of the resolved part.
   */
  appendResolvedEntry(entry: SessionEntry): void {
    const pushedEntry = this.pushEntry(entry);
    this.placeNotices(pushedEntry.notices, entry.uuid, undefined);
    if (transcriptShows(entry)) {
      this.placeEntryElements(pushedEntry);
    }
  }

  /** Records a resolved entry and returns what the transcript draws for
   *  it. Every resolved entry passes through, shown or not: thinking
   *  seconds, the cwd and the model and permission-mode notices read them
   *  all, in order. */
  private pushEntry(entry: SessionEntry): PushedEntry {
    this.frameElements.trackEntry(entry);
    const ownerNode = entryOwnerNode(entry);
    if (entry.uuid !== undefined && ownerNode !== entry.uuid) {
      this.ownerNodeByEntryId.set(entry.uuid, ownerNode!);
    }
    const { notices, entryElements } = this.transcriptElements.pushEntry(entry);
    return {
      entry,
      notices,
      elements: entryElements.every(isAssistantElement)
        ? withoutBlankText(suppressNoResponse(entryElements))
        : entryElements,
    };
  }

  /** An entry's notices (`NodeElements.notices`), into the resolved part before `beforeItem`, the first item of that
   *  entry; at the end without one. Keyed by the entry's uuid: an unkeyed
   *  item would join the pending part while anything pends. */
  private placeNotices(
    notices: readonly NoticeElement[],
    entryId: NodeId | undefined,
    beforeItem: TranscriptItem | undefined,
  ): void {
    for (const notice of notices) {
      const item: ElementItem = {
        kind: "element",
        nodeId: entryId,
        component: new ElementComponent(notice, this.levelOf),
      };
      this.transcriptItems.insert(item, null, "resolved", beforeItem);
    }
    if (notices.length > 0) {
      this.rebuild();
    }
  }

  /** An event's notices, drawn when it arrives and keyed by `nodeId`, so
   *  the event's resolution moves them and a replay draws them once. */
  addNotices(
    notices: readonly NoticeElement[],
    nodeId: NodeId | undefined,
  ): void {
    if (notices.length === 0) {
      return;
    }
    this.placeElements(
      {
        nodeId,
        parentToolUseId: null,
        timestampMs: undefined,
        messageId: undefined,
      },
      notices,
      "pending",
      undefined,
    );
  }

  private placeEntryElements({ entry, elements }: PushedEntry): void {
    const placedNode: PlacedNode = {
      nodeId: entryOwnerNode(entry),
      parentToolUseId: null,
      timestampMs: timestampMs(entry.timestamp),
      messageId:
        entry.type === "assistant" ? entryApiMessage(entry)?.id : undefined,
    };
    this.placeElements(
      placedNode,
      elements,
      "resolved",
      this.parentUserTurnItem(entry),
    );
  }

  /**
   * The merge resolved a node after the seed. The pending prefix through
   * the node's last item, plus the unkeyed items after it up to the next
   * keyed item or open stream, joins the resolved part. A node without an
   * entry keeps what its events drew at arrival. A node with an entry
   * (`resolvedNodeEntry`) is redrawn from it:
   * - The entry's notices (`NodeElements.notices`) go before the node's
   *   first item and replace the notice its frame drew at arrival.
   * - The item whose content may differ between frame and entry is
   *   re-rendered (`replaceItem`): the assistant item, or the user turn a
   *   dequeue echo rendered ahead of the file. A tool item's call and
   *   result are the same on both sides.
   * - With no such item, the entry runs through `placeEntryElements`, which
   *   renders what the frame did not and applies the entry's tool results.
   */
  resolve(
    // This is what you called StepResolvedNode elsewhere. Should resolution-buffer define this type as "LiveResolvedNode" or something?
    resolvedNode: PendingAtSeedResolvedNode | SubscriptionResolvedNode,
  ): void {
    const nodeId = resolvedNode.id;
    // Items drawn under one node share its key and are contiguous: an
    // assistant item with its tool items, or several notices.
    const firstNodeItem = this.transcriptItems
      .topLevelItems()
      .find((candidate) => candidate.nodeId === nodeId);
    this.transcriptItems.resolveThrough(nodeId);
    const entry = resolvedNodeEntry(resolvedNode);
    if (entry !== undefined) {
      this.redrawFromEntry(nodeId, firstNodeItem, this.pushEntry(entry));
    }
    // The move shifted the boundary between the parts.
    if (firstNodeItem !== undefined) {
      this.rebuild();
    }
  }

  /** Redraws the node `nodeId` from its resolved entry (see `resolve`).
   *  `firstNodeItem` is the first item the node drew at arrival. */
  private redrawFromEntry(
    nodeId: NodeId,
    firstNodeItem: TranscriptItem | undefined,
    pushedEntry: PushedEntry,
  ): void {
    // Branch on an item keyed `nodeId`, not on `renderedNodeIds`: a user
    // frame's entry still carries the tool results only the file has.
    const item = this.itemsByNodeId.get(nodeId);
    this.placeNotices(pushedEntry.notices, nodeId, firstNodeItem);
    // A `system` frame and its entry share a uuid (`entryNotices`), and a
    // frame that gives a notice gives nothing else (`sdkFrameNotices`).
    // So a notice as the node's first item is the frame's only item, and
    // the entry's notices replace it.
    if (
      firstNodeItem?.kind === "element" &&
      firstNodeItem.component.element.kind === "notice"
    ) {
      this.transcriptItems.remove(firstNodeItem);
    }
    if (transcriptShows(pushedEntry.entry)) {
      if (item === undefined) {
        this.placeEntryElements(pushedEntry);
      } else {
        this.replaceItem(item, pushedEntry);
      }
    }
  }

  /** Re-render `item`, the frame's rendering of the entry's uuid, from the
   *  entry: what the file records can differ from what the stream carried.
   *  An entry that is a command's output moves under its command
   *  (`moveOutputUnderCommand`), whatever item the frame rendered. Else a
   *  user turn's entry (a dequeue echo's merged text, a steer's
   *  attachment) replaces the turn's parts when it has any, and an
   *  assistant entry replaces the assistant elements (a frame carries
   *  `stop_reason: null`, its entry the final value). An entry's results
   *  go onto their tools. */
  private replaceItem(
    item: AssistantItem | UserTurnItem,
    { entry, elements }: PushedEntry,
  ): void {
    this.frameElements.stamp(timestampMs(entry.timestamp));
    const partElements = elements.filter(
      (element) => element.kind === "userTurnPart",
    );
    if (!this.moveOutputUnderCommand(item, partElements, entry)) {
      switch (item.kind) {
        case "userTurn":
          if (partElements.length > 0) {
            item.component.updateContent(partElements);
          }
          break;
        case "assistant": {
          const assistantElements = elements.filter(isAssistantElement);
          if (assistantElements.length > 0) {
            item.component.updateContent(assistantElements);
          }
          break;
        }
      }
    }
    for (const element of elements) {
      switch (element.kind) {
        case "toolResult":
          this.transcriptItems
            .tool(element.result.toolUseId)
            ?.updateResult(element.result);
          break;
        case "tool":
          if (element.apiMessageFacts !== undefined) {
            this.transcriptItems
              .tool(element.toolCallId)
              ?.updateApiMessageFacts(element.apiMessageFacts);
          }
          break;
        case "thinking":
        case "assistantText":
        case "hookOutput":
        case "userTurnPart":
        case "interruptMarker":
        case "attachment":
        case "compactBoundary":
        case "compactSummary":
        case "other":
        case "control":
        case "notice":
          break;
      }
    }
    this.rebuild();
  }

  /** A query output frame's item, once its entry names its command
   *  (`parentUuid`), moves under that command when it takes the output;
   *  true when moved. The live frame shares its entry's uuid, so `resolve`
   *  finds the item; it is an assistant frame for a local slash command
   *  (tests/sdk/slash-command-output.test.ts). */
  private moveOutputUnderCommand(
    item: AssistantItem | UserTurnItem,
    partElements: readonly UserTurnPartElement[],
    entry: SessionEntry,
  ): boolean {
    const outputElements = commandOutputElements(partElements);
    const command = this.parentUserTurnItem(entry);
    if (
      outputElements === undefined ||
      outputElements.length === 0 ||
      command === undefined ||
      command === item ||
      !command.component.attachOutput(outputElements)
    ) {
      return false;
    }
    this.removeItem(item);
    return true;
  }

  /** Take an item off the transcript, with what tracks it. */
  private removeItem(item: AssistantItem | UserTurnItem): void {
    switch (item.kind) {
      case "assistant": {
        const componentIndex = this.assistantComponents.indexOf(item.component);
        if (componentIndex !== -1) {
          this.assistantComponents.splice(componentIndex, 1);
        }
        break;
      }
      case "userTurn":
        break;
    }
    this.transcriptItems.remove(item);
    if (item.nodeId !== undefined) {
      this.itemsByNodeId.delete(item.nodeId);
    }
  }

  /** Drop a closed stream's component and item. The banners the item
   *  held back resolve once it is gone (`TranscriptItems`: the pending
   *  part never starts with an unkeyed item). */
  private discardStream(stream: MessageStream): void {
    this.removeItem(stream.item);
    this.rebuild();
  }

  /** cwd for header path abbreviation; InteractiveMode feeds it from
   *  AgentState.cwd, an entry from its `cwd`. */
  setCwd(cwd: string | undefined): void {
    this.frameElements.setCwd(cwd);
  }

  setToolsExpanded(expanded: boolean): void {
    this.transcriptToggles = {
      ...this.transcriptToggles,
      toolsExpanded: expanded,
    };
    this.applyLevelOf();
  }

  setCompactSummaryExpanded(expanded: boolean): void {
    this.transcriptToggles = {
      ...this.transcriptToggles,
      compactSummaryExpanded: expanded,
    };
    this.applyLevelOf();
  }

  setShowThinking(show: boolean): void {
    this.transcriptToggles = { ...this.transcriptToggles, showThinking: show };
    this.applyLevelOf(); // read-only tools coalesce only with thinking hidden
  }

  /** The level of each element kind under the policy and toggles: one
   *  closure per toggle state, so components' caches key on its identity. */
  private transcriptLevelOf(): (elementKind: ElementKind) => ExpansionLevel {
    const { presentationPolicy, transcriptToggles } = this;
    return (elementKind) =>
      transcriptLevel(elementKind, presentationPolicy, transcriptToggles);
  }

  /** The toggles' new `levelOf`, handed to every component that levels
   *  its elements. */
  private applyLevelOf(): void {
    this.levelOf = this.transcriptLevelOf();
    for (const component of this.assistantComponents) {
      component.setLevelOf(this.levelOf);
    }
    for (const tool of this.transcriptItems.tools()) {
      tool.setLevelOf(this.levelOf);
    }
    for (const item of this.transcriptItems.allItems()) {
      switch (item.kind) {
        case "userTurn":
        case "element":
          item.component.setLevelOf(this.levelOf);
          break;
        case "assistant":
        case "tool":
        case "plain":
          break;
      }
    }
    this.rebuild();
  }

  /** A notice in transcript order (also the caller's banner surface, so
   *  banners survive rebuilds). Keyed by `nodeId` when the banner renders an
   *  event, so resolving the event's node moves it; unkeyed it resolves with whatever
   *  precedes it. */
  addBanner(banner: Banner, nodeId?: NodeId): void {
    this.addPlain(spacedComponent(bannerComponent(banner)), nodeId, "pending");
  }

  private addPlain(
    component: Component,
    nodeId: NodeId | undefined,
    part: ItemPart,
  ): void {
    this.addItem({ kind: "plain", nodeId, component }, part);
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
    nodeId: NodeId | undefined,
    part: ItemPart,
    stream: MessageStream | undefined,
  ): AssistantItem {
    const item: AssistantItem = { kind: "assistant", nodeId, component };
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
