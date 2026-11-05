/**
 * The one classification of a session entry: the blocks it carries and the
 * facts its glyph needs, read by the tree, `format entries` and the TUI
 * (docs/specs/presentation-policy/stage-2-level-aware-entry-views.md).
 * Session entries are untrusted JSON; this is where an entry's `message`
 * becomes the SDK content types, narrowed by discriminant as far as the
 * conversions read it.
 */

import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { MessageParam } from "@anthropic-ai/sdk/resources";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../../core/generated/util.ts";
import { extractTextContent } from "../../core/generated/text.ts";
import {
  abnormalStopReason,
  hasText,
  interruptMarkerText,
  isPromptEntry,
  toolResultOnly,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import {
  messageContent,
  queuedCommandPrompt,
  type SessionEntry,
} from "../../core/session/file.ts";
import { renderAttachmentEntry } from "../../core/api-messages/render-attachment.ts";
import type { RenderAssistant } from "./render-types.ts";
import {
  renderAssistant,
  userTurnParts,
  userTurnPartsFromText,
  type UserTurnPart,
} from "./sdk-render.ts";
import type { ToolResult } from "./element.ts";
import { toolResultsOfContent } from "./tool-results-of-content.ts";

export type EntryContent =
  | {
      readonly kind: "compactBoundary";
      readonly preTokens: unknown;
      readonly postTokens: unknown;
    }
  | { readonly kind: "compactSummary"; readonly text: string }
  | {
      readonly kind: "userTurn";
      /** "prompt" for isPromptEntry: human-typed (idle or steered). */
      readonly textKind: UserTextKind;
      readonly parts: readonly UserTurnPart[];
      readonly interruptMarker: string | undefined;
      /** Tool results beside the text: an interrupt during a tool call is
       *  `[tool_result, text "[Request interrupted…]"]`. */
      readonly results: readonly ToolResult[];
    }
  | {
      readonly kind: "assistant";
      readonly message: RenderAssistant;
      /** Every content block is thinking or redacted_thinking (which
       *  RenderAssistant drops). */
      readonly thinkingOnly: boolean;
      readonly abnormalStopReason: string | undefined;
    }
  | {
      readonly kind: "toolResults";
      readonly results: readonly ToolResult[];
      /** Any tool_result block failed, including one without an id (which
       *  `results` cannot carry). */
      readonly anyFailed: boolean;
    }
  | {
      readonly kind: "attachment";
      readonly type: string;
      readonly payload: unknown;
      /** renderAttachmentEntry's texts; undefined when the CLI renders the
       *  attachment to nothing. */
      readonly wireTexts: readonly string[] | undefined;
    }
  | { readonly kind: "other"; readonly summary: string };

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

export type AttachmentContent = Extract<EntryContent, { kind: "attachment" }>;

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

function userTurn(
  entry: SessionEntry,
  textKind: UserTextKind,
  parts: readonly UserTurnPart[],
  content: MessageParam["content"] | undefined,
): EntryContent {
  return {
    kind: "userTurn",
    textKind,
    parts,
    interruptMarker: interruptMarkerText(entry),
    results:
      content === undefined
        ? []
        : toolResultsOfContent(content, entry.toolUseResult),
  };
}

function assistantContent(entry: SessionEntry): EntryContent | undefined {
  const rawContent = messageContent(entry);
  // A string content is one text block (the API's shorthand).
  const content =
    typeof rawContent === "string"
      ? [{ type: "text", text: rawContent, citations: null }]
      : rawContent;
  if (!isBlockArray(content) || !isRecord(entry.message)) {
    return undefined;
  }
  const stopReason = entry.message.stop_reason;
  return {
    kind: "assistant",
    message: renderAssistant(
      content as BetaMessage["content"],
      typeof stopReason === "string"
        ? (stopReason as BetaMessage["stop_reason"])
        : null,
    ),
    thinkingOnly:
      content.length > 0 &&
      content.every(
        (block) =>
          block.type === "thinking" || block.type === "redacted_thinking",
      ),
    abnormalStopReason: abnormalStopReason(entry),
  };
}

function stringField(entry: SessionEntry, key: string): string {
  const value = entry[key];
  return typeof value === "string" ? value : "";
}

/** The bookkeeping types' summaries; "" when the type has none (`system`
 *  entries read `system: <subtype>` through the generic fallback). */
function bookkeepingSummary(entry: SessionEntry): string {
  switch (entry.type) {
    case "permission-mode":
      return stringField(entry, "permissionMode");
    case "mode":
      return stringField(entry, "mode");
    case "ai-title":
      return stringField(entry, "aiTitle");
    case "custom-title":
      return stringField(entry, "customTitle");
    case "last-prompt":
      return stringField(entry, "lastPrompt");
    case "queue-operation": {
      const operation = stringField(entry, "operation");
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
      return stringField(entry, "trackingPath");
    case undefined:
    default:
      return "";
  }
}

function otherSummary(entry: SessionEntry): string {
  const summary = bookkeepingSummary(entry);
  if (summary !== "") {
    return summary;
  }
  const type = entry.type ?? "unknown";
  return entry.subtype === undefined ? type : `${type}: ${entry.subtype}`;
}

/** The one classification, first match wins: compact boundary → compact
 *  summary → prompt (isPromptEntry, incl. queued_command) → attachment →
 *  system/local_command (userTurn) → tool-result-only user → user with
 *  text (userTurn) → assistant → other. */
export function entryContent(entry: SessionEntry): EntryContent {
  if (entry.subtype === "compact_boundary") {
    const metadata = isRecord(entry.compactMetadata)
      ? entry.compactMetadata
      : {};
    return {
      kind: "compactBoundary",
      preTokens: metadata.preTokens,
      postTokens: metadata.postTokens,
    };
  }
  if (entry.isCompactSummary === true) {
    return {
      kind: "compactSummary",
      text: extractTextContent(messageContent(entry)),
    };
  }
  const content = entry.type === "user" ? userContent(entry) : undefined;
  if (isPromptEntry(entry)) {
    // A steer's attachment is the prompt verbatim; a `/command` is never
    // steered (tests/sdk/steer-slash-command.test.ts), so no expansion.
    const steeredPrompt = queuedCommandPrompt(entry);
    const parts =
      steeredPrompt !== undefined
        ? [{ kind: "prompt" as const, text: steeredPrompt }]
        : content === undefined
          ? []
          : userTurnParts(content);
    return userTurn(entry, "prompt", parts, content);
  }
  if (entry.type === "attachment") {
    const payload = entry.attachment;
    return {
      kind: "attachment",
      // The entry's type when the payload names none (a malformed entry).
      type:
        isRecord(payload) && typeof payload.type === "string"
          ? payload.type
          : "attachment",
      payload,
      wireTexts: renderAttachmentEntry(entry)?.texts,
    };
  }
  if (
    entry.type === "system" &&
    entry.subtype === "local_command" &&
    typeof entry.content === "string"
  ) {
    return userTurn(
      entry,
      "injected",
      userTurnPartsFromText(entry.content),
      undefined,
    );
  }
  if (entry.type === "user" && content !== undefined) {
    if (toolResultOnly(entry)) {
      return {
        kind: "toolResults",
        results: toolResultsOfContent(content, entry.toolUseResult),
        anyFailed:
          Array.isArray(content) &&
          content.some(
            (block) => block.type === "tool_result" && block.is_error === true,
          ),
      };
    }
    if (hasText(entry)) {
      return userTurn(entry, "injected", userTurnParts(content), content);
    }
  }
  if (entry.type === "assistant") {
    const assistant = assistantContent(entry);
    if (assistant !== undefined) {
      return assistant;
    }
  }
  return { kind: "other", summary: otherSummary(entry) };
}
