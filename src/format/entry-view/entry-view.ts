/**
 * Entry views: the one classification of a session entry into a glyph
 * (glyphs.ts vocabulary), a one-line summary and an approximate size in
 * model-visible chars, shared by `format tree`, `/tree` and `format
 * entries` (docs/specs/entry-views.md). Composed from the piece views —
 * `ToolView` per tool_use block, `AttachmentView` per attachment payload.
 */

import { isRecord } from "../../core/generated/util.ts";
import { abnormalStopReason } from "../../core/session/entry-predicates.ts";
import {
  messageContent,
  queuedCommandPrompt,
  type SessionEntry,
} from "../../core/session/file.ts";
import {
  contentBlocks,
  extractTextContent,
} from "../../core/generated/text.ts";
import {
  ASSISTANT_GLYPH,
  ATTACHMENT_GLYPH,
  COMPACT_BOUNDARY_GLYPH,
  COMPACT_SUMMARY_GLYPH,
  OTHER_ENTRY_GLYPH,
  TOOL_CALL_GLYPH,
  TOOL_RESULT_ERROR_GLYPH,
  TOOL_RESULT_GLYPH,
  USER_BUT_NON_HUMAN_GLYPH,
  USER_GLYPH,
} from "../glyphs.ts";
import { renderAttachmentEntry } from "../api-messages/render-attachment.ts";
import { oneLineHeader, toolViewFor } from "./tool-view/index.ts";
import { toolResultsOfContent } from "../sdk-render.ts";
import { attachmentViewFor } from "./attachment-view/index.ts";
import { oneLinePrefix } from "../../core/generated/text.ts";
import { jsonLength, recordCharCount } from "./payload.ts";
import { PLAIN_STYLE } from "../style.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";

export interface EntryView {
  readonly glyph: string;
  /** One line; `maxChars` is the sink's width — an upper bound on what it
   *  can show (the sink still truncates: it alone knows its columns). Text-
   *  bearing parts go through oneLinePrefix(text, maxChars). */
  // TDC: wait a second, why isn't this taking a BodyLevel argument? Why doesn't EntryView have a `body` method like ToolView? We need to be able to show all entries in collapsed or expanded view.
  summary(
    entry: SessionEntry,
    toolCalls: ReadonlyMap<string, ToolCall>,
    maxChars: number,
  ): string;
  size(entry: SessionEntry): number;
}

function recordBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return contentBlocks(messageContent(entry)).filter(isRecord);
}

function entryText(entry: SessionEntry): string {
  return extractTextContent(messageContent(entry));
}

/** Chars of the message's text: a string content, or its text blocks —
 *  summed, never joined. */
function messageTextLength(entry: SessionEntry): number {
  const content = messageContent(entry);
  if (typeof content === "string") {
    return content.length;
  }
  let length = 0;
  for (const block of contentBlocks(content)) {
    if (
      isRecord(block) &&
      block.type === "text" &&
      typeof block.text === "string"
    ) {
      length += block.text.length;
    }
  }
  return length;
}

export const compactBoundaryView: EntryView = {
  glyph: COMPACT_BOUNDARY_GLYPH,
  summary(entry) {
    const preTokens = isRecord(entry.compactMetadata)
      ? entry.compactMetadata.preTokens
      : undefined;
    return typeof preTokens === "number"
      ? `[compaction: ${Math.round(preTokens / 1000)}k tokens]`
      : "[compaction]";
  },
  size: () => 0,
};

export const compactSummaryView: EntryView = {
  glyph: COMPACT_SUMMARY_GLYPH,
  summary: (entry, _toolCalls, maxChars) =>
    oneLinePrefix(entryText(entry), maxChars),
  size: messageTextLength,
};

export const promptView: EntryView = {
  glyph: USER_GLYPH,
  summary: (entry, _toolCalls, maxChars) =>
    oneLinePrefix(queuedCommandPrompt(entry) ?? entryText(entry), maxChars),
  size: (entry) =>
    queuedCommandPrompt(entry)?.length ?? messageTextLength(entry),
};

/** The entry's type when the payload names none (a malformed entry). */
function attachmentType(entry: SessionEntry): string {
  return isRecord(entry.attachment) && typeof entry.attachment.type === "string"
    ? entry.attachment.type
    : "attachment";
}

/** Sized by what the attachment puts on the wire (docs/specs/api-messages.md
 *  criterion 5): the sum of its rendered texts, 0 when it renders nothing. */
export const attachmentEntryView: EntryView = {
  glyph: ATTACHMENT_GLYPH,
  summary(entry, _toolCalls, maxChars) {
    const type = attachmentType(entry);
    const summary = attachmentViewFor(type).header(entry.attachment, maxChars);
    return summary === "" ? type : `${type}: ${summary}`;
  },
  size(entry) {
    let size = 0;
    for (const text of renderAttachmentEntry(entry)?.texts ?? []) {
      size += text.length;
    }
    return size;
  },
};

/** An attachment the CLI renders to nothing. Entry-local: a tail
 *  `*_reminder_sent` record is re-sent on the next request
 *  (docs/specs/api-messages.md edge cases) but still shows `·`. */
export const attachmentSilentView: EntryView = {
  ...attachmentEntryView,
  glyph: OTHER_ENTRY_GLYPH,
};

export function toolResultBlocks(
  entry: SessionEntry,
): Record<string, unknown>[] {
  return recordBlocks(entry).filter((block) => block.type === "tool_result");
}

/** The call a result renders through when its call is unknown (a stream
 *  joined mid-turn, a resumed session's earlier calls). */
export const UNKNOWN_TOOL_CALL: ToolCall = { name: "tool", input: undefined };

/** The one-line result header of the entry's first (failed, if any) result, marked failed
 *  per `isError` (the classifier's verdict over all its result blocks). The
 *  entry's `toolUseResult` is the live `tool_use_result` (pinned by
 *  tests/sdk/ask-user-question.test.ts, 4.1). */
function toolResultSummary(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
  isError: boolean,
): string {
  const results = toolResultsOfContent(
    isRecord(entry.message) ? entry.message.content : undefined,
    entry.toolUseResult,
  );
  // A failed entry shows its failure, wherever the failing block is.
  const first =
    (isError ? results.find((r) => r.isError) : undefined) ?? results[0];
  const call =
    (first === undefined ? undefined : toolCalls.get(first.toolCallId)) ??
    UNKNOWN_TOOL_CALL;
  const { header } = toolViewFor(call.name).render(
    call.input,
    "one-line",
    { cwd: entryCwd(entry), style: PLAIN_STYLE },
    first,
  );
  return oneLineHeader(call.name, header, isError, maxChars);
}

function entryCwd(entry: SessionEntry): string | undefined {
  return typeof entry.cwd === "string" ? entry.cwd : undefined;
}

/** A result's content is a string or text blocks; anything else counts by
 *  its JSON. */
function toolResultSize(entry: SessionEntry): number {
  let size = 0;
  for (const block of toolResultBlocks(entry)) {
    const content = block.content;
    if (typeof content === "string") {
      size += content.length;
    } else if (Array.isArray(content)) {
      for (const part of content) {
        size +=
          isRecord(part) && typeof part.text === "string"
            ? part.text.length
            : jsonLength(part);
      }
    } else {
      size += jsonLength(content);
    }
  }
  return size;
}

export const toolResultView: EntryView = {
  glyph: TOOL_RESULT_GLYPH,
  summary: (entry, toolCalls, maxChars) =>
    toolResultSummary(entry, toolCalls, maxChars, false),
  size: toolResultSize,
};

export const toolResultErrorView: EntryView = {
  glyph: TOOL_RESULT_ERROR_GLYPH,
  summary: (entry, toolCalls, maxChars) =>
    toolResultSummary(entry, toolCalls, maxChars, true),
  size: toolResultSize,
};

export const userTextView: EntryView = {
  glyph: USER_BUT_NON_HUMAN_GLYPH,
  summary: (entry, _toolCalls, maxChars) =>
    oneLinePrefix(entryText(entry), maxChars),
  size: messageTextLength,
};

/** The call's pending one-line header. */
function toolCallPart(
  block: Record<string, unknown>,
  cwd: string | undefined,
  maxChars: number,
): string {
  const name = typeof block.name === "string" ? block.name : "tool";
  const { header } = toolViewFor(name).render(block.input, "one-line", {
    cwd,
    style: PLAIN_STYLE,
  });
  return oneLineHeader(name, header, false, maxChars);
}

function assistantSummary(
  entry: SessionEntry,
  _toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
): string {
  const cwd = entryCwd(entry);
  const parts: string[] = [];
  for (const block of recordBlocks(entry)) {
    if (block.type === "thinking") {
      const thought =
        typeof block.thinking === "string"
          ? oneLinePrefix(block.thinking, maxChars)
          : "";
      parts.push(thought === "" ? "[thinking]" : `[thinking] ${thought}`);
    } else if (block.type === "tool_use") {
      parts.push(toolCallPart(block, cwd, maxChars));
    }
  }
  const text = oneLinePrefix(entryText(entry), maxChars);
  if (text !== "") {
    parts.push(text);
  } else {
    const stopReason = abnormalStopReason(entry);
    if (stopReason !== undefined) {
      parts.push(`(${stopReason})`);
    }
  }
  return parts.length === 0 ? "(no content)" : parts.join(" ");
}

function assistantSize(entry: SessionEntry): number {
  const content = messageContent(entry);
  let size = typeof content === "string" ? content.length : 0;
  for (const block of recordBlocks(entry)) {
    if (block.type === "thinking" && typeof block.thinking === "string") {
      size += block.thinking.length;
    } else if (block.type === "text" && typeof block.text === "string") {
      size += block.text.length;
    } else if (block.type === "tool_use") {
      size += recordCharCount(block.input);
    }
  }
  return size;
}

export const assistantToolCallView: EntryView = {
  glyph: TOOL_CALL_GLYPH,
  summary: assistantSummary,
  size: assistantSize,
};

export const assistantView: EntryView = {
  glyph: ASSISTANT_GLYPH,
  summary: assistantSummary,
  size: assistantSize,
};

/** An all-thinking assistant: the CLI drops it from the wire (unless a
 *  same-`message.id` sibling carried content — not visible from one
 *  entry; docs/specs/api-messages.md WORK LOG 2026-09-30). */
export const assistantThinkingOnlyView: EntryView = {
  ...assistantView,
  glyph: OTHER_ENTRY_GLYPH,
};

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
    default:
      return "";
  }
}

export const otherView: EntryView = {
  glyph: OTHER_ENTRY_GLYPH,
  summary(entry, _toolCalls, maxChars) {
    const summary = bookkeepingSummary(entry);
    if (summary !== "") {
      return oneLinePrefix(summary, maxChars);
    }
    const type = entry.type ?? "unknown";
    return entry.subtype === undefined ? type : `${type}: ${entry.subtype}`;
  },
  size: () => 0,
};
