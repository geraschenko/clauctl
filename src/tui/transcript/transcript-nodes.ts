/**
 * A frame as the transcript's node: the fields `Transcript` keys and
 * places an assistant or user node by, and a user node's elements. A
 * session entry gives the same fields itself, and its elements come from
 * `TranscriptElements.entryElements`.
 */

import { asEntryId, type NodeId } from "../../core/ids.ts";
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
import type { SdkFrame } from "../../core/protocol/index.ts";

/** An assistant frame's node. One API response is several: the CLI
 *  sends a frame per content block, all sharing `messageId`. */
export interface AssistantNode {
  readonly nodeId: NodeId;
  readonly parentToolUseId: string | null;
  /** undefined: arrival time (`TimeTracker`). */
  readonly timestampMs: number | undefined;
  /** The API message's id: it owns the stream
   *  (`MessageStreams.finalizeBlock`). */
  readonly messageId: string;
}

/** What a user message builds (`userMessageElements`, then its results). */
export type UserNodeElement =
  InterruptMarkerElement | UserTurnPartElement | ToolResultElement;

/** A user frame's node, with what it draws. */
export interface UserNode {
  readonly nodeId: NodeId | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  /** Its turn (the interrupt marker alone, else the parts), then its
   *  results; a replay's turn is empty. */
  readonly elements: readonly UserNodeElement[];
}

/** The SDK types omit `timestamp`, which assistant frames and the
 *  daemon's entry echoes (`entryToSessionMessage`) carry at runtime. */
function frameTimestampMs(frame: SdkFrame): number | undefined {
  return timestampMs((frame as { timestamp?: unknown }).timestamp);
}

export function assistantNodeOfFrame(
  frame: Extract<SdkFrame, { type: "assistant" }>,
): AssistantNode {
  return {
    nodeId: asEntryId(frame.uuid),
    parentToolUseId: frame.parent_tool_use_id,
    timestampMs: frameTimestampMs(frame),
    messageId: frame.message.id,
  };
}

/** A replay (command output the CLI marked `isReplay`) contributes only
 *  its tool results. Its results' calls come from `callOf`, else
 *  `UNKNOWN_TOOL_CALL`. */
export function userNodeOfFrame(
  frame: Extract<SdkFrame, { type: "user" }>,
  callOf: (toolCallId: string) => ToolCall | undefined,
): UserNode {
  // The CLI writes `isReplay: false` on frames the SDK type declares
  // without the field.
  const isReplay = (frame as { isReplay?: boolean }).isReplay === true;
  const results = toolResultsOfContent(
    frame.message.content,
    frame.tool_use_result,
  );
  return {
    nodeId: asEntryId(frame.uuid),
    parentToolUseId: frame.parent_tool_use_id,
    timestampMs: frameTimestampMs(frame),
    elements: [
      ...(isReplay
        ? []
        : userMessageElements(
            userTurnParts(frame.message.content),
            interruptMarkerText(frame),
            frameTextKind(frame),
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
