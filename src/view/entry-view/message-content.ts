/** Reading a raw entry's message content, for sizes. */

import { isRecord } from "../../core/generated/util.ts";
import { contentBlocks } from "../../core/generated/text.ts";
import { messageContent, type SessionEntry } from "../../core/session/file.ts";

export function recordBlocks(entry: SessionEntry): Record<string, unknown>[] {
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
