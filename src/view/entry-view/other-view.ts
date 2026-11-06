/** The entry view of an entry no other view claims: its summary line. */

import type { EntryContent } from "../element/index.ts";
import { oneLineClip, OTHER_ENTRY_GLYPH } from "../style/index.ts";
import type { EntryView } from "./entry-view.ts";

export const otherEntryView: EntryView<
  Extract<EntryContent, { kind: "other" }>
> = {
  glyph: () => OTHER_ENTRY_GLYPH,
  size: () => 0,
  shown: (content, _toolCalls, levelOf) =>
    levelOf({ kind: "other" }) === "hidden" ? undefined : content,
  render: (_entry, { summary }, _toolCalls, _levelOf, { width }) => ({
    lines: [oneLineClip(summary, width)],
  }),
};
