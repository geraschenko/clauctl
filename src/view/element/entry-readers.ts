/**
 * Readers of a session entry's fields for `entryElements` and
 * `entryPlaceholder`. Session entries are untrusted JSON; this is where an
 * entry's `message` becomes the SDK content types, narrowed by
 * discriminant as far as the conversions read it.
 */

import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { MessageParam } from "@anthropic-ai/sdk/resources";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord, stringField } from "../../core/generated/util.ts";
import type { SessionEntry } from "../../core/session/file.ts";

/** An array of records with a string `type`, whose text, thinking and
 *  tool_use blocks carry the string fields the content conversions read. */
function isBlockArray(content: unknown): content is { type: string }[] {
  return Array.isArray(content) && content.every(isWellFormedBlock);
}

function isWellFormedBlock(block: unknown): boolean {
  if (!isRecord(block) || typeof block.type !== "string") {
    return false;
  }
  switch (block.type) {
    case "text":
      return typeof block.text === "string";
    case "thinking":
      return typeof block.thinking === "string";
    case "tool_use":
      return typeof block.id === "string" && typeof block.name === "string";
    default:
      return true;
  }
}

/** A user message's content; undefined when an entry's is malformed. */
export function userContent(
  userMessage: SessionEntry | SDKUserMessage,
): MessageParam["content"] | undefined {
  const message: unknown = userMessage.message;
  const content = isRecord(message) ? message.content : undefined;
  return typeof content === "string" || isBlockArray(content)
    ? (content as MessageParam["content"])
    : undefined;
}

/** An assistant entry's API message, which the CLI files as it came
 *  from the API; undefined when malformed. Every assistant entry carries
 *  a string id, a content block array, a usage record and a string or
 *  null stop_reason (tests/sdk/api-message-facts.test.ts "every
 *  assistant entry carries a string message id…"); `ApiMessageFacts`
 *  relies on them. */
export function entryApiMessage(entry: SessionEntry): BetaMessage | undefined {
  const message = entry.message;
  if (
    !isRecord(message) ||
    typeof message.id !== "string" ||
    !isBlockArray(message.content) ||
    !isRecord(message.usage) ||
    (typeof message.stop_reason !== "string" && message.stop_reason !== null)
  ) {
    return undefined;
  }
  return message as unknown as BetaMessage;
}

/** The bookkeeping types' summaries; "" when the type has none (`system`
 *  entries read `system: <subtype>` through the generic fallback). */
function bookkeepingSummary(entry: SessionEntry): string {
  switch (entry.type) {
    case "permission-mode":
      return stringField(entry, "permissionMode") ?? "";
    case "mode":
      return stringField(entry, "mode") ?? "";
    case "ai-title":
      return stringField(entry, "aiTitle") ?? "";
    case "custom-title":
      return stringField(entry, "customTitle") ?? "";
    case "last-prompt":
      return stringField(entry, "lastPrompt") ?? "";
    case "queue-operation": {
      const operation = stringField(entry, "operation") ?? "";
      return operation === "enqueue" && typeof entry.content === "string"
        ? `enqueue: ${entry.content}`
        : operation;
    }
    case "file-history-snapshot": {
      const backups =
        isRecord(entry.snapshot) && isRecord(entry.snapshot.trackedFileBackups)
          ? Object.keys(entry.snapshot.trackedFileBackups).length
          : 0;
      return `${backups} tracked file backup${backups === 1 ? "" : "s"}`;
    }
    case "file-history-delta":
      return stringField(entry, "trackingPath") ?? "";
    case undefined:
    default:
      return "";
  }
}

/** An `other` element's summary: the bookkeeping type's, else the
 *  entry's type and subtype. */
export function otherSummary(entry: SessionEntry): string {
  const summary = bookkeepingSummary(entry);
  if (summary !== "") {
    return summary;
  }
  const type = entry.type ?? "unknown";
  return entry.subtype === undefined ? type : `${type}: ${entry.subtype}`;
}
