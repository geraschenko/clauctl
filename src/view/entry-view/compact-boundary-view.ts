/** The entry view of a compaction boundary: no elements, a fixed header. */

import type { EntryContent } from "../element/index.ts";
import { clipToWidth, COMPACT_BOUNDARY_GLYPH } from "../style/index.ts";
import type { EntryView } from "./entry-view.ts";

export const compactBoundaryEntryView: EntryView<
  Extract<EntryContent, { kind: "compactBoundary" }>
> = {
  glyph: () => COMPACT_BOUNDARY_GLYPH,
  size: () => 0,
  shown: (content, _toolCalls, levelOf) =>
    levelOf({ kind: "compactBoundary" }) === "hidden" ? undefined : content,
  render: (_entry, { preTokens }, _toolCalls, _levelOf, { width }) => ({
    lines: [
      clipToWidth(
        typeof preTokens === "number"
          ? `[compaction: ${Math.round(preTokens / 1000)}k tokens]`
          : "[compaction]",
        width,
      ),
    ],
  }),
};
