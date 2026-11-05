/** The entry view of an assistant message: one element per content block. */

import { messageContent, type SessionEntry } from "../../core/session/file.ts";
import {
  renderingHeader,
  assistantRenderableElements,
  blockElementKind,
  type ElementKind,
  markdownTextView,
  oneLineHeader,
  thinkingSummary,
  thinkingView,
  toolViewFor,
  type PresentationContext,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import {
  ASSISTANT_GLYPH,
  OTHER_ENTRY_GLYPH,
  TOOL_CALL_GLYPH,
} from "../style/index.ts";
import { recordCharCount } from "../payload.ts";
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
  render: (entry, shown, _toolCalls, levelOf, { style, maxChars }) => ({
    header: joinedHeader(
      headerParts(entry, shown, { style, maxChars }),
      maxChars,
    ),
    ...elementsBody(
      assistantRenderableElements(shown.message, {
        cwd: entryCwd(entry),
        maxChars,
        style,
        resultOf: () => undefined,
      }),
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
  { style, maxChars }: PresentationContext,
): string[] {
  const parts: string[] = [];
  const texts: string[] = [];
  for (const block of message.content) {
    if (block.type === "thinking") {
      parts.push(
        thinkingSummary(
          renderingHeader(
            thinkingView.render(block.thinking, "one-line", { maxChars }),
          ),
        ),
      );
    } else if (block.type === "toolCall") {
      const header = renderingHeader(
        toolViewFor(block.name).render(block.arguments, "one-line", {
          cwd: entryCwd(entry),
          style,
          toolName: block.name,
        }),
      );
      parts.push(oneLineHeader(block.name, header ?? {}, false, maxChars));
    } else {
      texts.push(block.text);
    }
  }
  const text =
    renderingHeader(
      markdownTextView.render(texts.join("\n"), "one-line", { maxChars }),
    ) ?? "";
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
