/**
 * The transcript's input from either source: a query frame (SDK message)
 * or a session entry, built into one frame shape so `Transcript` renders
 * both alike.
 */

import type { UUID } from "node:crypto";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  queuedCommandSourceUuid,
  type SessionEntry,
} from "../../core/session/file.ts";
import {
  interruptMarkerText,
  frameTextKind,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { EntryContent, ToolResult } from "../../view/element/index.ts";
import {
  userTurnParts,
  type UserTurnPart,
  toolResultsOfContent,
} from "../../view/element/index.ts";
import { timestampMs } from "../../core/session/record-time.ts";

/** An assistant message as either source delivers it: a query frame or a
 *  session entry. */
export interface AssistantFrame {
  readonly uuid: UUID;
  readonly parentToolUseId: string | null;
  /** undefined: arrival time (`TimeTracker`). */
  readonly timestampMs: number | undefined;
  /** As the API sent it; its `id` owns the stream
   *  (`StreamingComponent.streamingMessage.partial.id`). */
  readonly betaMessage: BetaMessage;
}

/** A user message's turn and tool results, as either source delivers it. */
export interface UserFrame {
  readonly uuid: UUID | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  readonly interruptMarker: string | undefined;
  /** Who wrote its text: its text parts take that kind's level. */
  readonly textKind: UserTextKind;
  readonly parts: readonly UserTurnPart[];
  readonly results: readonly ToolResult[];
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
    uuid: message.uuid,
    parentToolUseId: message.parent_tool_use_id,
    timestampMs: messageTimestampMs(message),
    betaMessage: message.message,
  };
}

/** Undefined for a uuid-less entry, which nothing can key. */
export function entryAssistantFrame(
  entry: SessionEntry,
  content: Extract<EntryContent, { kind: "assistant" }>,
): AssistantFrame | undefined {
  if (entry.uuid === undefined) {
    return undefined;
  }
  return {
    uuid: entry.uuid,
    parentToolUseId: null,
    timestampMs: timestampMs(entry.timestamp),
    betaMessage: content.betaMessage,
  };
}

/** A replay (command output the CLI marked `isReplay`) contributes only
 *  its tool results. */
export function messageUserFrame(
  message: Extract<SDKMessage, { type: "user" }>,
): UserFrame {
  // The CLI writes `isReplay: false` on frames the SDK type declares
  // without the field.
  const isReplay = (message as { isReplay?: boolean }).isReplay === true;
  return {
    uuid: message.uuid,
    parentToolUseId: message.parent_tool_use_id,
    timestampMs: messageTimestampMs(message),
    interruptMarker: isReplay ? undefined : interruptMarkerText(message),
    textKind: frameTextKind(message),
    parts: isReplay ? [] : userTurnParts(message.message.content),
    results: toolResultsOfContent(
      message.message.content,
      message.tool_use_result,
    ),
  };
}

/** The user frame of an entry `entryContent` classified as a user turn or
 *  tool results. */
export function entryUserFrame(
  entry: SessionEntry,
  content: Extract<EntryContent, { kind: "userTurn" | "toolResults" }>,
): UserFrame {
  const isTurn = content.kind === "userTurn";
  return {
    uuid: queuedCommandSourceUuid(entry) ?? entry.uuid,
    parentToolUseId: null,
    timestampMs: timestampMs(entry.timestamp),
    interruptMarker: isTurn ? content.interruptMarker : undefined,
    textKind: isTurn ? content.textKind : "injected",
    parts: isTurn ? content.parts : [],
    results: content.results,
  };
}
