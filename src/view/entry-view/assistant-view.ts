/** The entry view of an assistant message: one element per content block. */

import { messageContent, type SessionEntry } from "../../core/session/file.ts";
import {
  assistantRenderableElements,
  blockElementKind,
  type ElementKind,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import {
  ASSISTANT_GLYPH,
  OTHER_ENTRY_GLYPH,
  TOOL_CALL_GLYPH,
} from "../style/index.ts";
import { recordCharCount } from "../payload.ts";
import { elementsLines } from "./elements-lines.ts";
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
  render(entry, shown, _toolCalls, levelOf, presentationContext) {
    const lines = elementsLines(
      assistantRenderableElements(shown.message, {
        cwd: entryCwd(entry),
        presentationContext,
        resultOf: () => undefined,
      }),
      levelOf,
    );
    return {
      lines:
        lines.length === 0 && shown.abnormalStopReason !== undefined
          ? [`(${shown.abnormalStopReason})`]
          : lines,
    };
  },
};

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
