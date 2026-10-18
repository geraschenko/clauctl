/** The entry-view registry: the only module that imports the views. */

import type { EntryContent } from "../entry-content.ts";
import { assistantEntryView } from "./assistant-view.ts";
import { attachmentEntryView } from "./attachment-view.ts";
import { compactBoundaryEntryView } from "./compact-boundary-view.ts";
import { compactSummaryEntryView } from "./compact-summary-view.ts";
import type { EntryView } from "./entry-view.ts";
import { otherEntryView } from "./other-view.ts";
import { toolResultsEntryView } from "./tool-results-view.ts";
import { userTurnEntryView } from "./user-turn-view.ts";

export const entryViews: {
  readonly [K in EntryContent["kind"]]: EntryView<
    Extract<EntryContent, { kind: K }>
  >;
} = {
  compactBoundary: compactBoundaryEntryView,
  compactSummary: compactSummaryEntryView,
  userTurn: userTurnEntryView,
  assistant: assistantEntryView,
  toolResults: toolResultsEntryView,
  attachment: attachmentEntryView,
  other: otherEntryView,
};

export function entryViewFor(content: EntryContent): EntryView<EntryContent> {
  // The mapped type pairs each kind with its view; TypeScript cannot
  // correlate the two through the union, hence the widening.
  return entryViews[content.kind] as EntryView<EntryContent>;
}
