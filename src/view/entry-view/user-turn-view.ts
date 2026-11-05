/** The entry view of a user turn: one element per part. */

import { oneLinePrefix } from "../../core/generated/text.ts";
import { queuedCommandPrompt } from "../../core/session/file.ts";
import {
  renderingHeader,
  userTurnPartElementKind,
  userTurnPartView,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import { USER_BUT_NON_HUMAN_GLYPH, USER_GLYPH } from "../style/index.ts";
import { elementsBody, joinedHeader } from "./element-bodies.ts";
import type { EntryView } from "./entry-view.ts";
import { messageTextLength } from "./message-content.ts";

export const userTurnEntryView: EntryView<
  Extract<EntryContent, { kind: "userTurn" }>
> = {
  glyph: ({ textKind }) => {
    switch (textKind) {
      case "prompt":
        return USER_GLYPH;
      case "injected":
        return USER_BUT_NON_HUMAN_GLYPH;
    }
  },
  size: (entry) =>
    queuedCommandPrompt(entry)?.length ?? messageTextLength(entry),
  shown(content, _toolCalls, levelOf) {
    if (content.parts.length === 0) {
      return levelOf({ kind: content.textKind }) === "hidden"
        ? undefined
        : content;
    }
    const parts = content.parts.filter(
      (part) =>
        levelOf(userTurnPartElementKind(part, content.textKind)) !== "hidden",
    );
    return parts.length === 0 ? undefined : { ...content, parts };
  },
  render: (_entry, { parts, textKind }, _toolCalls, levelOf, { maxChars }) => ({
    header: joinedHeader(
      parts.map(
        // A command part's header is its raw command line; collapse it.
        (part) =>
          oneLinePrefix(
            renderingHeader(
              userTurnPartView.render(part, "one-line", { maxChars }),
            ) ?? "",
            maxChars,
          ),
      ),
      maxChars,
    ),
    ...elementsBody(
      parts.map((part) => ({
        kind: userTurnPartElementKind(part, textKind),
        render: (level) => userTurnPartView.render(part, level, { maxChars }),
      })),
      levelOf,
      maxChars,
    ),
  }),
};
