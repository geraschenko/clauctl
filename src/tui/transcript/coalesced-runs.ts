/** Grouping a transcript part's items into coalesced runs and joining
 *  the parts' blocks. */

import type { Component } from "@earendil-works/pi-tui";
import { joinBlocks } from "../components/spacing.ts";
import {
  type CoalescedClause,
  runSegments,
} from "../../view/element-view/index.ts";
import { coalescedRunLines } from "./coalesced-line.ts";
import type { TranscriptItem } from "./transcript-item.ts";

/** The item's clauses in a coalesced run; undefined when it stands
 *  alone (user turns, plain items, an item with lines). */
export function itemClauses(
  item: TranscriptItem,
): readonly CoalescedClause[] | undefined {
  switch (item.kind) {
    case "plain":
    case "userTurn":
      return undefined;
    case "assistant":
    case "tool":
    case "attachment":
      return item.component.coalescedClauses();
  }
}

/**
 * The parts as one component: within each part, each run of items with
 * clauses draws as its coalesced line (never spaced), any other item as
 * its own lines; runs end at a part's edge; joinBlocks across all the
 * parts. The grouping walks every item, so it happens here, once per
 * change, never per render; a render reads each run's current clauses,
 * so a delta that changes a clause but not whether its item gives
 * clauses needs no regrouping.
 */
export function coalescedRunsComponent(
  parts: readonly (readonly TranscriptItem[])[],
  hint: () => string | undefined,
): Component {
  const segments = parts.flatMap((items) => runSegments(items, itemClauses));
  return {
    render(width) {
      return joinBlocks(
        segments.map((segment) => {
          switch (segment.kind) {
            case "run":
              return coalescedRunLines(segment.run, hint(), width);
            case "item":
              return segment.item.component.render(width);
          }
        }),
      );
    },
    invalidate() {
      for (const item of parts.flat()) {
        item.component.invalidate();
      }
    },
  };
}
