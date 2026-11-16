/**
 * The fold of one assistant API message's raw stream events
 * (`stream_event`; includePartialMessages is an invariant) into the
 * message as delivered so far. A turn holds several API messages; each
 * `message_start` begins a StreamingMessage. Its `partial` is a
 * `BetaMessage`, so `assistantElements` builds streaming and finalized
 * messages alike.
 */

import type {
  BetaContentBlock,
  BetaMessage,
  BetaRawMessageStreamEvent,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";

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

export function beginMessage(message: BetaMessage): StreamingMessage {
  return { partial: { ...message, content: [] }, blocks: [] };
}

/** With `block` in slot `index` (undefined empties the slot). */
function withBlock(
  streamingMessage: StreamingMessage,
  index: number,
  block: BetaContentBlock | undefined,
): StreamingMessage {
  const blocks = [...streamingMessage.blocks];
  blocks[index] = block;
  return {
    partial: {
      ...streamingMessage.partial,
      content: blocks.filter((slot) => slot !== undefined),
    },
    blocks,
  };
}

/** Without block `index`, once an `assistant` frame carries that block
 *  finalized (transcript.ts). */
export function withoutBlock(
  streamingMessage: StreamingMessage,
  index: number,
): StreamingMessage {
  return withBlock(streamingMessage, index, undefined);
}

/** Text and thinking deltas extend their block; tool-input JSON,
 *  signatures and citations are not accumulated (the finalized frame
 *  carries them). */
export function foldStreamEvent(
  streamingMessage: StreamingMessage,
  event: BetaRawMessageStreamEvent,
): StreamingMessage {
  switch (event.type) {
    case "content_block_start":
      return withBlock(streamingMessage, event.index, event.content_block);
    case "content_block_delta": {
      const existing = streamingMessage.blocks[event.index];
      const delta = event.delta;
      if (delta.type === "text_delta" && existing?.type === "text") {
        return withBlock(streamingMessage, event.index, {
          ...existing,
          text: existing.text + delta.text,
        });
      }
      if (delta.type === "thinking_delta" && existing?.type === "thinking") {
        return withBlock(streamingMessage, event.index, {
          ...existing,
          thinking: existing.thinking + delta.thinking,
        });
      }
      return streamingMessage;
    }
    case "message_start":
    case "message_delta":
    case "message_stop":
    case "content_block_stop":
      return streamingMessage;
  }
  // The runtime API can emit event types absent from the SDK's declared
  // union; they carry no content, so ignore them like the known
  // non-content events above.
  return streamingMessage;
}
