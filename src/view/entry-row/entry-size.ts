/** What the marks read from a raw entry, where elements lose detail: the
 *  per-kind sizes, and an id-less failed result. */

import { isRecord } from "../../core/generated/util.ts";
import { contentBlocks } from "../../core/generated/text.ts";
import {
  messageContent,
  queuedCommandPrompt,
  type SessionEntry,
} from "../../core/session/file.ts";
import { jsonLength, recordCharCount } from "../payload.ts";

function recordBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return contentBlocks(messageContent(entry)).filter(isRecord);
}

/** Chars of the message's text: a string content, or its text blocks —
 *  summed, never joined. */
export function messageTextLength(entry: SessionEntry): number {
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

/** Chars of the thinking, text and tool-call inputs. */
export function assistantSize(entry: SessionEntry): number {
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

/** A result's content is a string or text blocks; anything else counts by
 *  its JSON. */
export function toolResultSize(entry: SessionEntry): number {
  let size = 0;
  for (const block of recordBlocks(entry)) {
    if (block.type !== "tool_result") {
      continue;
    }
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

/** A steered prompt's text, else the message's text. */
export function userTurnSize(entry: SessionEntry): number {
  return queuedCommandPrompt(entry)?.length ?? messageTextLength(entry);
}

/** A `tool_result` block without an id failed (no ToolResult carries it). */
export function anyIdlessResultFailed(entry: SessionEntry): boolean {
  return recordBlocks(entry).some(
    (block) =>
      block.type === "tool_result" &&
      typeof block.tool_use_id !== "string" &&
      block.is_error === true,
  );
}
