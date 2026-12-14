import type { CoalescedRun } from "./coalesced-line.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";

export type RunSegment<Item, RunItem extends Item = Item> =
  | {
      readonly kind: "run";
      readonly run: CoalescedRun;
      /** The items that gave the run a clause, in order. */
      readonly runItems: readonly RunItem[];
    }
  | { readonly kind: "item"; readonly item: Item };

function isCoalescedRun(
  clauses: readonly CoalescedClause[],
): clauses is CoalescedRun {
  return clauses.length > 0;
}

/** Items in order, consecutive clauses merged into runs. Only a
 *  `RunItem` (`isRunItem`) can give clauses. An item that is none, or
 *  whose clauses are undefined, stands alone and ends the run; an empty
 *  list joins the run and adds nothing. */
export function runSegments<Item, RunItem extends Item>(
  items: readonly Item[],
  isRunItem: (item: Item) => item is RunItem,
  clausesOf: (runItem: RunItem) => readonly CoalescedClause[] | undefined,
): RunSegment<Item, RunItem>[] {
  const segments: RunSegment<Item, RunItem>[] = [];
  let clauses: CoalescedClause[] = [];
  let runItems: RunItem[] = [];
  const endRun = (): void => {
    if (isCoalescedRun(clauses)) {
      segments.push({ kind: "run", run: clauses, runItems });
      clauses = [];
      runItems = [];
    }
  };
  for (const item of items) {
    const runItem = isRunItem(item) ? item : undefined;
    const itemClauses = runItem && clausesOf(runItem);
    if (runItem === undefined || itemClauses === undefined) {
      endRun();
      segments.push({ kind: "item", item });
    } else if (itemClauses.length > 0) {
      clauses.push(...itemClauses);
      runItems.push(runItem);
    }
  }
  endRun();
  return segments;
}
