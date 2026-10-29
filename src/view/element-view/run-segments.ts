import type { CoalescedRun } from "./coalesced-line.ts";
import type { CoalescedClause } from "./view-rendering.ts";

export type RunSegment<Item> =
  | { readonly kind: "run"; readonly run: CoalescedRun }
  | { readonly kind: "item"; readonly item: Item };

export function isCoalescedRun(
  clauses: readonly CoalescedClause[],
): clauses is CoalescedRun {
  return clauses.length > 0;
}

/** Items in order, consecutive clauses merged into runs: an item whose
 *  clauses are undefined stands alone and ends the run; an empty list
 *  joins the run and adds nothing. */
export function runSegments<Item>(
  items: readonly Item[],
  clausesOf: (item: Item) => readonly CoalescedClause[] | undefined,
): RunSegment<Item>[] {
  const segments: RunSegment<Item>[] = [];
  let clauses: CoalescedClause[] = [];
  const endRun = (): void => {
    if (isCoalescedRun(clauses)) {
      segments.push({ kind: "run", run: clauses });
      clauses = [];
    }
  };
  for (const item of items) {
    const itemClauses = clausesOf(item);
    if (itemClauses === undefined) {
      endRun();
      segments.push({ kind: "item", item });
    } else {
      clauses.push(...itemClauses);
    }
  }
  endRun();
  return segments;
}
