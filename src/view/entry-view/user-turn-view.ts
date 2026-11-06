/** The entry view of a user turn: one element per part. */

import { queuedCommandPrompt } from "../../core/session/file.ts";
import {
  placedUserTurnPart,
  userTurnPartElementKind,
  userTurnPartView,
} from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import { USER_BUT_NON_HUMAN_GLYPH, USER_GLYPH } from "../style/index.ts";
import { elementsLines } from "./elements-lines.ts";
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
  render: (
    _entry,
    { parts, textKind },
    _toolCalls,
    levelOf,
    presentationContext,
  ) => ({
    lines: elementsLines(
      parts.map((part) => ({
        kind: userTurnPartElementKind(part, textKind),
        // A one-line part (coalesced declines to it) is the row, behind
        // the tree's glyph.
        render: (level) =>
          level === "coalesced" || level === "one-line"
            ? userTurnPartView.render(part, level, presentationContext)
            : placedUserTurnPart(part, level, presentationContext),
      })),
      levelOf,
    ),
  }),
};
