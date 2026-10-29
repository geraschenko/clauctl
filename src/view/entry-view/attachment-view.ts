/** The entry view of an attachment: one element, its attachment view. */

import { hookAdditionalContext } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  attachmentViewFor,
  type ElementKind,
  renderingHeader,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import { ATTACHMENT_GLYPH, OTHER_ENTRY_GLYPH } from "../style/index.ts";
import { elementsBody, joinedHeader } from "./element-bodies.ts";
import type { EntryView } from "./entry-view.ts";
import { toolKind } from "./tool-element.ts";

type AttachmentContent = Extract<EntryContent, { kind: "attachment" }>;

export const attachmentEntryView: EntryView<AttachmentContent> = {
  // An attachment the CLI renders to nothing shows `·`. Entry-local: a
  // tail `*_reminder_sent` record is re-sent on the next request
  // (docs/specs/api-messages.md edge cases) but still shows `·`.
  glyph: ({ wireTexts }) =>
    wireTexts === undefined ? OTHER_ENTRY_GLYPH : ATTACHMENT_GLYPH,
  // Sized by what the attachment puts on the wire
  // (docs/specs/api-messages.md criterion 5).
  size: (_entry, { wireTexts }) =>
    (wireTexts ?? []).reduce((size, text) => size + text.length, 0),
  shown: (content, toolCalls, levelOf) =>
    levelOf(attachmentKind(content, toolCalls)) === "hidden"
      ? undefined
      : content,
  render(_entry, shown, toolCalls, levelOf, maxChars) {
    const { type, payload, wireTexts } = shown;
    const context = { maxChars, type };
    const view = attachmentViewFor(type);
    return {
      header: joinedHeader(
        [
          renderingHeader(
            view.render(payload, wireTexts, "one-line", context),
          ) ?? "",
        ],
        maxChars,
      ),
      ...elementsBody(
        [
          {
            kind: attachmentKind(shown, toolCalls),
            render: (level) => view.render(payload, wireTexts, level, context),
          },
        ],
        levelOf,
        maxChars,
      ),
    };
  },
};

/** A hook context is its call's element; any other attachment its own. */
function attachmentKind(
  content: AttachmentContent,
  toolCalls: ReadonlyMap<string, ToolCall>,
): ElementKind {
  const hookContext = hookAdditionalContext(content.payload);
  return hookContext === undefined
    ? { kind: "attachment", type: content.type }
    : toolKind(toolCalls, hookContext.toolUseId);
}
