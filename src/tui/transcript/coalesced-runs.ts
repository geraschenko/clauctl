/** Grouping a transcript part's items into coalesced runs and joining
 *  the parts' blocks. */

import type { Component } from "@earendil-works/pi-tui";
import { joinBlocks } from "../components/spacing.ts";
import {
  type CoalescedClause,
  runSegments,
} from "../../view/element-view/index.ts";
import { coalescedRunLines } from "./coalesced-line.ts";
import type {
  AssistantItem,
  ElementItem,
  ToolItem,
  TranscriptItem,
} from "./transcript-item.ts";

/** An item whose component can give clauses to a coalesced run and
 *  draw outside one (`coalescedClauses`, `renderOutsideRun`). */
type RunItem = AssistantItem | ToolItem | ElementItem;

/** Which item kinds have a component with the two methods. A plain item
 *  holds no element (a banner). A user turn's parts are elements, and a
 *  policy may coalesce them, but no user-turn part view gives a clause,
 *  so they show at one-line (`showAtLevel`) and `UserTurnComponent` has
 *  no clause to pass on. */
function isRunItem(item: TranscriptItem): item is RunItem {
  switch (item.kind) {
    case "plain":
    case "userTurn":
      return false;
    case "assistant":
    case "tool":
    case "element":
      return true;
  }
}

/** The item's clauses in a coalesced run; undefined when it stands
 *  alone (no run item, or one with lines). */
export function itemClauses(
  item: TranscriptItem,
): readonly CoalescedClause[] | undefined {
  return isRunItem(item) ? item.component.coalescedClauses() : undefined;
}

/**
 * The parts as one component: within each part, each run of items with
 * clauses draws as its coalesced line (never spaced), any other item as
 * its own lines; runs end at a part's edge; joinBlocks across all the
 * parts. A run of one clause draws as its item at one-line
 * (`renderOutsideRun`): a line that names the one thing says more than
 * a count of one. A run's line carries `hint`: every element shows more
 * at a lines level than its clause does. The grouping walks every item,
 * so it happens here, once per change, never per render; a render reads
 * each run's current clauses, so a delta that changes a clause but not
 * whether its item gives clauses needs no regrouping.
 */
export function coalescedRunsComponent(
  parts: readonly (readonly TranscriptItem[])[],
  hint: () => string | undefined,
): Component {
  const segments = parts.flatMap((items) =>
    runSegments(items, isRunItem, (runItem) =>
      runItem.component.coalescedClauses(),
    ),
  );
  return {
    render(width) {
      return joinBlocks(
        segments.map((segment) => {
          switch (segment.kind) {
            case "run": {
              const [loneItem] = segment.runItems;
              if (segment.run.length === 1 && loneItem !== undefined) {
                return loneItem.component.renderOutsideRun(width);
              }
              return coalescedRunLines(segment.run, hint(), width);
            }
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
