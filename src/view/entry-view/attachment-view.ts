/** The entry view of an attachment: one element, a hook output or the
 *  attachment itself. */

import {
  elementKind,
  elementLevel,
  elementView,
} from "../element-view/index.ts";
import { type AttachmentContent, attachmentElement } from "../element/index.ts";
import { ATTACHMENT_GLYPH, OTHER_ENTRY_GLYPH } from "../style/index.ts";
import { elementsLines } from "./elements-lines.ts";
import type { EntryView } from "./entry-view.ts";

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
    elementLevel(
      attachmentElement(content, (id) => toolCalls.get(id)),
      levelOf,
    ) === "hidden"
      ? undefined
      : content,
  render(_entry, shown, toolCalls, levelOf, presentationContext) {
    const element = attachmentElement(shown, (id) => toolCalls.get(id));
    return {
      lines: elementsLines(
        [
          {
            kind: elementKind(element),
            render: (level) =>
              elementView.render(element, level, presentationContext),
          },
        ],
        () => elementLevel(element, levelOf),
      ),
    };
  },
};
