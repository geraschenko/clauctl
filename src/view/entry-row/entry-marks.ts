/** An entry's glyph and size: what its row shows of the whole entry. */

import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { Element } from "../element/index.ts";
import {
  ASSISTANT_GLYPH,
  ATTACHMENT_GLYPH,
  COMPACT_BOUNDARY_GLYPH,
  COMPACT_SUMMARY_GLYPH,
  INTERRUPT_GLYPH,
  OTHER_ENTRY_GLYPH,
  THINKING_GLYPH,
  TOOL_CALL_GLYPH,
  TOOL_RESULT_ERROR_GLYPH,
  TOOL_RESULT_GLYPH,
  USER_BUT_NON_HUMAN_GLYPH,
  USER_GLYPH,
} from "../style/index.ts";
import {
  anyIdlessResultFailed,
  assistantSize,
  messageTextLength,
  toolResultSize,
  userTurnSize,
} from "./entry-size.ts";

/** What the row shows of the whole entry, hidden elements included. */
export interface EntryMarks {
  readonly glyph: string;
  /** Model-visible chars; reads the raw entry where elements lose detail
   *  (non-text tool-result parts). */
  readonly size: number;
}

/** The marks of an entry with these elements (`entryElements`). An
 *  entry's elements share one origin, so the first one's kind selects the
 *  rules. */
export function entryMarks(
  entry: SessionEntry,
  elements: readonly [Element, ...Element[]],
): EntryMarks {
  const [first] = elements;
  switch (first.kind) {
    case "thinking":
    case "assistantText":
    case "tool":
      return {
        glyph: elements.some((element) => element.kind === "tool")
          ? TOOL_CALL_GLYPH
          : elements.every((element) => element.kind === "thinking")
            ? THINKING_GLYPH
            : ASSISTANT_GLYPH,
        size: assistantSize(entry),
      };
    case "toolResult":
      return {
        glyph:
          elements.some(
            (element) =>
              element.kind === "toolResult" && element.result.isError,
          ) || anyIdlessResultFailed(entry)
            ? TOOL_RESULT_ERROR_GLYPH
            : TOOL_RESULT_GLYPH,
        size: toolResultSize(entry),
      };
    case "userTurnPart":
      return {
        glyph: userTextGlyph(first.textKind),
        size: userTurnSize(entry),
      };
    case "interruptMarker":
      return { glyph: INTERRUPT_GLYPH, size: userTurnSize(entry) };
    case "attachment":
    case "hookOutput":
      // An attachment the CLI renders to nothing shows `·`. Entry-local: a
      // tail `*_reminder_sent` record is re-sent on the next request
      // (docs/specs/api-messages.md edge cases) but still shows `·`.
      // Sized by what the attachment puts on the wire
      // (docs/specs/api-messages.md criterion 5).
      return {
        glyph:
          first.wireTexts === undefined ? OTHER_ENTRY_GLYPH : ATTACHMENT_GLYPH,
        size: (first.wireTexts ?? []).reduce(
          (size, text) => size + text.length,
          0,
        ),
      };
    case "compactSummary":
      return { glyph: COMPACT_SUMMARY_GLYPH, size: messageTextLength(entry) };
    case "compactBoundary":
      return { glyph: COMPACT_BOUNDARY_GLYPH, size: 0 };
    case "other":
    case "control":
      return { glyph: OTHER_ENTRY_GLYPH, size: 0 };
  }
}

function userTextGlyph(textKind: UserTextKind): string {
  switch (textKind) {
    case "prompt":
      return USER_GLYPH;
    case "injected":
      return USER_BUT_NON_HUMAN_GLYPH;
  }
}
