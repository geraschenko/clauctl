/** The entry view of an assistant message: one element per content block. */

import { messageContent, type SessionEntry } from "../../core/session/file.ts";
import {
  blockElementKind,
  type ElementKind,
  markdownTextView,
  oneLineHeader,
  thinkingSummary,
  thinkingView,
  toolViewFor,
} from "../element-view/index.ts";
import type { EntryContent } from "../entry-content.ts";
import {
  ASSISTANT_GLYPH,
  OTHER_ENTRY_GLYPH,
  TOOL_CALL_GLYPH,
} from "../glyphs.ts";
import { recordCharCount } from "../payload.ts";
import { PLAIN_STYLE } from "../style.ts";
import { elementsBody, joinedHeader } from "./element-bodies.ts";
import type { EntryView } from "./entry-view.ts";
import { recordBlocks } from "./message-content.ts";
import { entryCwd } from "./tool-element.ts";

type AssistantContent = Extract<EntryContent, { kind: "assistant" }>;

export const assistantEntryView: EntryView<AssistantContent> = {
  glyph: ({ message, thinkingOnly }) =>
    message.content.some((block) => block.type === "toolCall")
      ? TOOL_CALL_GLYPH
      : thinkingOnly
        ? OTHER_ENTRY_GLYPH
        : ASSISTANT_GLYPH,
  size: assistantSize,
  shown(content, _toolCalls, levelOf) {
    const isShown = (kind: ElementKind): boolean => levelOf(kind) !== "hidden";
    if (content.message.content.length === 0) {
      return isShown({ kind: "assistantText" }) ||
        content.abnormalStopReason !== undefined
        ? content
        : undefined;
    }
    const blocks = content.message.content.filter((block) =>
      isShown(blockElementKind(block)),
    );
    return blocks.length === 0 && content.abnormalStopReason === undefined
      ? undefined
      : { ...content, message: { ...content.message, content: blocks } };
  },
  render: (entry, shown, _toolCalls, levelOf, maxChars) => ({
    // TDC: is there anything that ensures this stays in sync with renderAssistant in src/view/sdk-render.ts, or src/tui/components/assistant-message.ts? I'm feeling confused about whether we're producing two separate code paths for rendering entries vs SDK messages. Of course they have to be separate because entries and SDK messages are different, but I want them to convert to a common format and use shared code as soon as possible. Help me get a better handle on how/whether this is happening. I got pulled away on another project for a couple of days, so I think I lost some context. You may have to catch me up to speed.
    header: joinedHeader(headerParts(entry, shown, maxChars), maxChars),
    ...elementsBody(
      shown.message.content.map((block) => ({
        kind: blockElementKind(block),
        render: (level) => {
          switch (block.type) {
            case "thinking":
              return thinkingView.render(block.thinking, level, { maxChars });
            case "text":
              return markdownTextView.render(block.text, level, { maxChars });
            case "toolCall":
              return toolViewFor(block.name).render(block.arguments, level, {
                cwd: entryCwd(entry),
                style: PLAIN_STYLE,
                toolName: block.name,
              });
          }
        },
      })),
      levelOf,
      maxChars,
    ),
  }),
};

/** Thinking and tool calls one part each in order, then the joined text
 *  (or the abnormal stop); "(no content)" when nothing remains. */
function headerParts(
  entry: SessionEntry,
  { message, abnormalStopReason }: AssistantContent,
  maxChars: number,
): string[] {
  const parts: string[] = [];
  const texts: string[] = [];
  for (const block of message.content) {
    if (block.type === "thinking") {
      parts.push(
        thinkingSummary(
          thinkingView.render(block.thinking, "one-line", { maxChars }).header,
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
    markdownTextView.render(texts.join("\n"), "one-line", { maxChars })
      .header ?? "";
  if (text !== "") {
    parts.push(text);
  } else if (abnormalStopReason !== undefined) {
    parts.push(`(${abnormalStopReason})`);
  }
  return parts.length === 0 ? ["(no content)"] : parts;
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
