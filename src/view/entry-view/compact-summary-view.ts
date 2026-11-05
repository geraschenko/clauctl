/** The entry view of a compaction summary: one plain-text element. */

import { plainTextView, renderingHeader } from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import { COMPACT_SUMMARY_GLYPH } from "../style/index.ts";
import { elementsBody, joinedHeader } from "./element-bodies.ts";
import type { EntryView } from "./entry-view.ts";
import { messageTextLength } from "./message-content.ts";

export const compactSummaryEntryView: EntryView<
  Extract<EntryContent, { kind: "compactSummary" }>
> = {
  glyph: () => COMPACT_SUMMARY_GLYPH,
  size: messageTextLength,
  shown: (content, _toolCalls, levelOf) =>
    levelOf({ kind: "compactSummary" }) === "hidden" ? undefined : content,
  render: (_entry, { text }, _toolCalls, levelOf, { maxChars }) => ({
    header: joinedHeader(
      [
        renderingHeader(plainTextView.render(text, "one-line", { maxChars })) ??
          "",
      ],
      maxChars,
    ),
    ...elementsBody(
      [
        {
          kind: { kind: "compactSummary" },
          render: (level) => plainTextView.render(text, level, { maxChars }),
        },
      ],
      levelOf,
      maxChars,
    ),
  }),
};
