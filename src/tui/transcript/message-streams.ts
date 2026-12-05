import type { NodeId } from "../../core/ids.ts";
import { isDeepStrictEqual } from "node:util";
import type {
  BetaMessage,
  BetaRawMessageStreamEvent,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { AssistantMessageComponent } from "../components/assistant-message.ts";
import {
  type AssistantElement,
  beginMessage,
  foldStreamEvent,
  type StreamingMessage,
  withoutBlock,
} from "../../view/element/index.ts";
import { itemClauses } from "./coalesced-runs.ts";
import type { AssistantNode } from "./transcript-nodes.ts";
import type { AssistantItem } from "./transcript-item.ts";

/** One open API message. */
export interface MessageStream {
  readonly component: AssistantMessageComponent;
  readonly item: AssistantItem;
}

interface OpenStream extends MessageStream {
  /** Its message so far; `partial.id` (the API message id) is the
   *  stream's owner. */
  streamingMessage: StreamingMessage;
  /** Uuids of the response's `assistant` messages seen so far, from either
   *  side: the CLI emits one per content block, in block order, between
   *  the block's `content_block_start` and `content_block_stop`
   *  (tests/sdk/stream-classification.test.ts), so the count is the next
   *  block index to leave the partial. */
  readonly finalizedNodeIds: Set<NodeId>;
}

/** The open API message per `parent_tool_use_id`: folds its events into
 *  its component, takes finalized blocks out of it, and closes it. */
export class MessageStreams {
  private readonly streamsByKey = new Map<string, OpenStream>();
  private readonly streamElements: (
    streamingMessage: StreamingMessage,
  ) => AssistantElement[];

  /** `streamElements`: the elements a stream's message shows so far. */
  constructor(
    streamElements: (streamingMessage: StreamingMessage) => AssistantElement[],
  ) {
    this.streamElements = streamElements;
  }

  /** `message_start`: `item` (holding `component`) now shows the stream. */
  open(
    parentToolUseId: string | null,
    message: BetaMessage,
    item: AssistantItem,
  ): void {
    this.streamsByKey.set(parentToolUseId ?? "", {
      component: item.component,
      item,
      streamingMessage: beginMessage(message),
      finalizedNodeIds: new Set(),
    });
  }

  /** A delta or block event, into the stream's component; no-op when no
   *  stream is open at `parentToolUseId`. True when the stream's item's
   *  clauses changed (it switched between clauses and lines, or a block
   *  entered or left its run), so the runs must regroup; ordinary deltas
   *  change only the item's own lines. */
  fold(
    parentToolUseId: string | null,
    event: BetaRawMessageStreamEvent,
  ): boolean {
    const stream = this.streamsByKey.get(parentToolUseId ?? "");
    if (stream === undefined) {
      return false;
    }
    const clausesBefore = itemClauses(stream.item);
    stream.streamingMessage = foldStreamEvent(stream.streamingMessage, event);
    stream.component.updateContent(
      this.streamElements(stream.streamingMessage),
    );
    return !isDeepStrictEqual(itemClauses(stream.item), clausesBefore);
  }

  /** The stream showing `assistantNode`'s message, with the node's block taken
   *  out of it (once per uuid); undefined when the open stream is another
   *  message's: the query stream finalizes A before opening B, but A's
   *  entry can arrive after B's `message_start`. */
  finalizeBlock(assistantNode: AssistantNode): MessageStream | undefined {
    const stream = this.streamsByKey.get(assistantNode.parentToolUseId ?? "");
    if (
      stream === undefined ||
      stream.streamingMessage.partial.id !== assistantNode.messageId
    ) {
      return undefined;
    }
    if (!stream.finalizedNodeIds.has(assistantNode.nodeId)) {
      stream.streamingMessage = withoutBlock(
        stream.streamingMessage,
        stream.finalizedNodeIds.size,
      );
      stream.finalizedNodeIds.add(assistantNode.nodeId);
      stream.component.updateContent(
        this.streamElements(stream.streamingMessage),
      );
    }
    return stream;
  }

  /** `message_stop`: the stream, no longer open; its item is the caller's
   *  to remove. Every block has left it for its own item by then, so what
   *  remains is at most blocks the elements dropped. */
  close(parentToolUseId: string | null): MessageStream | undefined {
    const key = parentToolUseId ?? "";
    const stream = this.streamsByKey.get(key);
    this.streamsByKey.delete(key);
    return stream;
  }

  clear(): void {
    this.streamsByKey.clear();
  }
}
