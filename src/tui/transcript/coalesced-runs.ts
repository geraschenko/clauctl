/** Grouping a transcript part's items into coalesced runs, at the width
 *  each render gets. */

import { type Component, Container } from "@earendil-works/pi-tui";
import {
  type CoalescedClause,
  runSegments,
} from "../../view/element-view/index.ts";
import { coalescedLineComponent } from "./coalesced-line.ts";
import type { TranscriptItem } from "./transcript-item.ts";

/** The item's clauses in a coalesced run at `width`; undefined when it
 *  stands alone (user turns, plain items, a streaming assistant, or a view
 *  that gives no clause). */
export function itemClauses(
  item: TranscriptItem,
  width: number,
): readonly CoalescedClause[] | undefined {
  switch (item.kind) {
    case "plain":
    case "userTurn":
      return undefined;
    case "assistant":
      return item.rendered === undefined
        ? undefined
        : item.component.coalescedClauses(width);
    case "tool":
    case "attachment":
      return item.component.coalescedClauses(width);
  }
}

/**
 * The items as one component: each run of items with clauses draws as its
 * coalesced line, any other item as its own component. The grouping is
 * cached for the last width; the items' components cache their renderings,
 * so an item's clauses and its lines are one rendering.
 */
export function coalescedRunsComponent<
  Item extends { readonly component: Component },
>(
  items: readonly Item[],
  clausesAt: (
    item: Item,
    width: number,
  ) => readonly CoalescedClause[] | undefined,
  hint: () => string | undefined,
): Component {
  const container = new Container();
  let groupedWidth: number | undefined;
  return {
    render(width) {
      if (groupedWidth !== width) {
        groupedWidth = width;
        container.clear();
        for (const segment of runSegments(items, (item) =>
          clausesAt(item, width),
        )) {
          switch (segment.kind) {
            case "run":
              container.addChild(coalescedLineComponent(segment.run, hint));
              break;
            case "item":
              container.addChild(segment.item.component);
              break;
          }
        }
      }
      return container.render(width);
    },
    invalidate() {
      groupedWidth = undefined;
      container.invalidate();
    },
  };
}
