/**
 * Entry views: a session entry's tree row — a glyph (glyphs.ts vocabulary),
 * a one-line summary and an approximate size in model-visible chars —
 * shared by `format tree`, `/tree` and `format entries`
 * (docs/specs/entry-views.md). Classified once by `entryContent`; the
 * summary joins the block views' one-line headers.
 */

import { isRecord } from "../../core/generated/util.ts";
import {
  queuedCommandPrompt,
  messageContent,
  type SessionEntry,
} from "../../core/session/file.ts";
import { contentBlocks } from "../../core/generated/text.ts";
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
import { oneLinePrefix } from "../../core/generated/text.ts";
import { PLAIN_STYLE } from "../style.ts";
import type { RenderToolResult } from "../render-types.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { attachmentRendering } from "./attachment-view/index.ts";
import { entryContent, type EntryContent } from "./entry-content.ts";
import { jsonLength, recordCharCount } from "./payload.ts";
import { textRendering, thinkingSummary } from "./text-view.ts";
import { oneLineHeader, toolViewFor } from "./tool-view/index.ts";
import { userTurnRendering } from "./user-turn-view.ts";

export interface EntryView<C extends EntryContent> {
  /** Reads content for the variants: failed result, thinking-only
   *  assistant, attachment rendered to nothing. */
  glyph(content: C): string;
  /** One line joining the one-line headers of the entry's blocks;
   *  `maxChars` is the sink's width — an upper bound on what it can show
   *  (the sink still truncates: it alone knows its columns). Reads the raw
   *  entry for its cwd (tool headers abbreviate paths). */
  summary(
    entry: SessionEntry,
    content: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    maxChars: number,
  ): string;
  /** Model-visible chars; reads the raw entry where content loses detail
   *  (non-text tool-result parts). */
  size(entry: SessionEntry, content: C): number;
}

type EntryViews = {
  readonly [K in EntryContent["kind"]]: EntryView<
    Extract<EntryContent, { kind: K }>
  >;
};

export interface EntryRow {
  readonly glyph: string;
  readonly summary: string;
  readonly size: number;
}

function recordBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return contentBlocks(messageContent(entry)).filter(isRecord);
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

function toolResultBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return recordBlocks(entry).filter((block) => block.type === "tool_result");
}

/** The call a result renders through when its call is unknown (a stream
 *  joined mid-turn, a resumed session's earlier calls). */
export const UNKNOWN_TOOL_CALL: ToolCall = { name: "tool", input: undefined };

function entryCwd(entry: SessionEntry): string | undefined {
  return typeof entry.cwd === "string" ? entry.cwd : undefined;
}

/** The one-line result header of the entry's first (failed, if any)
 *  result, marked failed per `isError` (any result block failed). The entry's
 *  `toolUseResult` is the live `tool_use_result` (pinned by
 *  tests/sdk/ask-user-question.test.ts, 4.1). */
function toolResultSummary(
  results: readonly RenderToolResult[],
  isError: boolean,
  cwd: string | undefined,
  toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
): string {
  // A failed entry shows its failure, wherever the failing block is.
  const first =
    (isError ? results.find((r) => r.isError) : undefined) ?? results[0];
  const call =
    (first === undefined ? undefined : toolCalls.get(first.toolCallId)) ??
    UNKNOWN_TOOL_CALL;
  const { header } = toolViewFor(call.name).render(
    call.input,
    "one-line",
    { cwd, style: PLAIN_STYLE, toolName: call.name },
    first,
  );
  return oneLineHeader(call.name, header, isError, maxChars);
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

const ENTRY_VIEWS: EntryViews = {
  compactBoundary: {
    glyph: () => COMPACT_BOUNDARY_GLYPH,
    summary: (_entry, { preTokens }) =>
      typeof preTokens === "number"
        ? `[compaction: ${Math.round(preTokens / 1000)}k tokens]`
        : "[compaction]",
    size: () => 0,
  },
  compactSummary: {
    glyph: () => COMPACT_SUMMARY_GLYPH,
    summary: (_entry, { text }, _toolCalls, maxChars) =>
      textRendering(text, "plain", "one-line", { maxChars }).header ?? "",
    size: messageTextLength,
  },
  userTurn: {
    glyph: ({ isPrompt }) => (isPrompt ? USER_GLYPH : USER_BUT_NON_HUMAN_GLYPH),
    summary: (_entry, { views }, _toolCalls, maxChars) =>
      oneLinePrefix(
        views
          .map(
            (view) =>
              userTurnRendering(view, "one-line", { maxChars }).header ?? "",
          )
          .join(" "),
        maxChars,
      ),
    size: (entry) =>
      queuedCommandPrompt(entry)?.length ?? messageTextLength(entry),
  },
  assistant: {
    glyph: ({ message, thinkingOnly }) =>
      message.content.some((block) => block.type === "toolCall")
        ? TOOL_CALL_GLYPH
        : thinkingOnly
          ? OTHER_ENTRY_GLYPH
          : ASSISTANT_GLYPH,
    summary(entry, { message, abnormalStopReason }, _toolCalls, maxChars) {
      const parts: string[] = [];
      const texts: string[] = [];
      for (const block of message.content) {
        if (block.type === "thinking") {
          parts.push(
            thinkingSummary(
              textRendering(block.thinking, "thinking", "one-line", {
                maxChars,
              }).header,
            ),
          );
        } else if (block.type === "toolCall") {
          const { header } = toolViewFor(block.name).render(
            block.arguments,
            "one-line",
            { cwd: entryCwd(entry), style: PLAIN_STYLE, toolName: block.name },
          );
          parts.push(oneLineHeader(block.name, header, false, maxChars));
        } else {
          texts.push(block.text);
        }
      }
      const text =
        textRendering(texts.join("\n"), "markdown", "one-line", { maxChars })
          .header ?? "";
      if (text !== "") {
        parts.push(text);
      } else if (abnormalStopReason !== undefined) {
        parts.push(`(${abnormalStopReason})`);
      }
      return parts.length === 0 ? "(no content)" : parts.join(" ");
    },
    size: assistantSize,
  },
  toolResults: {
    glyph: ({ anyFailed }) =>
      anyFailed ? TOOL_RESULT_ERROR_GLYPH : TOOL_RESULT_GLYPH,
    summary: (entry, { results, anyFailed }, toolCalls, maxChars) =>
      toolResultSummary(
        results,
        anyFailed,
        entryCwd(entry),
        toolCalls,
        maxChars,
      ),
    size: toolResultSize,
  },
  attachment: {
    // An attachment the CLI renders to nothing shows `·`. Entry-local: a
    // tail `*_reminder_sent` record is re-sent on the next request
    // (docs/specs/api-messages.md edge cases) but still shows `·`.
    glyph: ({ wireTexts }) =>
      wireTexts === undefined ? OTHER_ENTRY_GLYPH : ATTACHMENT_GLYPH,
    summary: (_entry, { type, payload, wireTexts }, _toolCalls, maxChars) =>
      attachmentRendering(type, payload, wireTexts, "one-line", { maxChars })
        .header ?? type,
    // Sized by what the attachment puts on the wire
    // (docs/specs/api-messages.md criterion 5).
    size: (_entry, { wireTexts }) =>
      (wireTexts ?? []).reduce((size, text) => size + text.length, 0),
  },
  other: {
    glyph: () => OTHER_ENTRY_GLYPH,
    summary: (_entry, { summary }, _toolCalls, maxChars) =>
      oneLinePrefix(summary, maxChars),
    size: () => 0,
  },
};

/** An entry's tree row: `entryContent`, then its kind's view. */
export function entryRow(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
): EntryRow {
  const content = entryContent(entry);
  // The mapped EntryViews type pairs each kind with its view; TypeScript
  // cannot correlate the two through the union, hence the widening.
  const view = ENTRY_VIEWS[content.kind] as EntryView<EntryContent>;
  return {
    glyph: view.glyph(content),
    summary: view.summary(entry, content, toolCalls, maxChars),
    size: view.size(entry, content),
  };
}
