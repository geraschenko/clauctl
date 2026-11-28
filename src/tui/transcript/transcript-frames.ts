/**
 * The transcript's query frames (SDK messages) as frame data: the fields
 * `Transcript` keys and places by, and a user frame's elements. A session
 * entry's frame fields come from the entry, its elements from
 * `TranscriptElements.entryElements`.
 */

import { asEntryId, type NodeId } from "../../core/ids.ts";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  interruptMarkerText,
  frameTextKind,
} from "../../core/session/entry-predicates.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  type InterruptMarkerElement,
  type ToolResultElement,
  toolResultsOfContent,
  UNKNOWN_TOOL_CALL,
  userMessageElements,
  userTurnParts,
  type UserTurnPartElement,
} from "../../view/element/index.ts";
import { timestampMs } from "../../core/session/record-time.ts";

/** An assistant query frame. */
export interface AssistantFrame {
  readonly nodeId: NodeId;
  readonly parentToolUseId: string | null;
  /** undefined: arrival time (`TimeTracker`). */
  readonly timestampMs: number | undefined;
  /** The API message's id: it owns the stream
   *  (`MessageStreams.finalizeBlock`). */
  readonly messageId: string;
}

/** What a user message builds (`userMessageElements`, then its results). */
export type UserFrameElement =
  InterruptMarkerElement | UserTurnPartElement | ToolResultElement;

/** A user query frame. */
export interface UserFrame {
  readonly nodeId: NodeId | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  /** Its turn (the interrupt marker alone, else the parts), then its
   *  results; a replay's turn is empty. */
  readonly elements: readonly UserFrameElement[];
}

/** The SDK types omit `timestamp`, which assistant frames and the
 *  daemon's entry echoes (`entryToSessionMessage`) carry at runtime. */
function messageTimestampMs(message: SDKMessage): number | undefined {
  return timestampMs((message as { timestamp?: unknown }).timestamp);
}

export function messageAssistantFrame(
  message: Extract<SDKMessage, { type: "assistant" }>,
): AssistantFrame {
  return {
    nodeId: asEntryId(message.uuid),
    parentToolUseId: message.parent_tool_use_id,
    timestampMs: messageTimestampMs(message),
    messageId: message.message.id,
  };
}

/** A replay (command output the CLI marked `isReplay`) contributes only
 *  its tool results. Its results' calls come from `callOf`, else
 *  `UNKNOWN_TOOL_CALL`. */
export function messageUserFrame(
  message: Extract<SDKMessage, { type: "user" }>,
  callOf: (toolCallId: string) => ToolCall | undefined,
): UserFrame {
  // The CLI writes `isReplay: false` on frames the SDK type declares
  // without the field.
  const isReplay = (message as { isReplay?: boolean }).isReplay === true;
  const results = toolResultsOfContent(
    message.message.content,
    message.tool_use_result,
  );
  return {
    nodeId: asEntryId(message.uuid),
    parentToolUseId: message.parent_tool_use_id,
    timestampMs: messageTimestampMs(message),
    elements: [
      ...(isReplay
        ? []
        : userMessageElements(
            userTurnParts(message.message.content),
            interruptMarkerText(message),
            frameTextKind(message),
          )),
      ...results.map((result): ToolResultElement => ({
        kind: "toolResult",
        call: callOf(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
        cwd: undefined,
        result,
      })),
    ],
  };
}
