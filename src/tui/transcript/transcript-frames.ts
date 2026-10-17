/**
 * The transcript's input from either source: a query frame (SDK message)
 * or a session entry, built into one frame shape so `Transcript` renders
 * both alike.
 */

import type { UUID } from "node:crypto";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../../core/generated/util.ts";
import {
  queuedCommandSourceUuid,
  type SessionEntry,
} from "../../core/session/file.ts";
import {
  interruptMarkerText,
  frameTextKind,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import type { EntryContent } from "../../view/entry-view/index.ts";
import type {
  RenderAssistant,
  RenderToolResult,
} from "../../view/render-types.ts";
import {
  renderAssistant,
  toolResultsOfContent,
  userTurnViews,
  type UserTurnView,
} from "../../view/sdk-render.ts";
import { suppressNoResponse } from "./suppress-no-response.ts";
import { timestampMs } from "./time-tracker.ts";

/** An assistant message as either source delivers it: a query frame or a
 *  session entry. */
export interface AssistantFrame {
  readonly uuid: UUID;
  readonly parentToolUseId: string | null;
  /** The stream owner (`StreamingComponent.apiMessageId`). */
  readonly apiMessageId: string | undefined;
  /** undefined: arrival time (`TimeTracker`). */
  readonly timestampMs: number | undefined;
  readonly rendered: RenderAssistant;
}

/** A user message's turn and tool results, as either source delivers it. */
export interface UserFrame {
  readonly uuid: UUID | undefined;
  readonly parentToolUseId: string | null;
  readonly timestampMs: number | undefined;
  readonly interruptMarker: string | undefined;
  /** Who wrote its text: its text views take that kind's level. */
  readonly textKind: UserTextKind;
  readonly views: readonly UserTurnView[];
  readonly results: readonly RenderToolResult[];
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
    apiMessageId: message.message.id,
    timestampMs: messageTimestampMs(message),
    rendered: suppressNoResponse(
      renderAssistant(message.message.content, message.message.stop_reason),
    ),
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
    apiMessageId:
      isRecord(entry.message) && typeof entry.message.id === "string"
        ? entry.message.id
        : undefined,
    timestampMs: timestampMs(entry.timestamp),
    rendered: suppressNoResponse(content.message),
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
    views: isReplay ? [] : userTurnViews(message.message.content),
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
    views: isTurn ? content.views : [],
    results: content.results,
  };
}
