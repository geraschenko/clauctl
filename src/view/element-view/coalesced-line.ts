import type { Style } from "../style.ts";
import { sameElementKind } from "./element-kind.ts";
import type { CoalescedClause } from "./view-rendering.ts";

/** A run's clauses: a run has at least one. */
export type CoalescedRun = readonly [CoalescedClause, ...CoalescedClause[]];

export function isCoalescedRun(
  clauses: readonly CoalescedClause[],
): clauses is CoalescedRun {
  return clauses.length > 0;
}

/** A run's clauses merged (see CoalescedClause), joined by ", ", first
 *  letter capitalized. */
export function coalescedLine(run: CoalescedRun, style: Style): string {
  const mergedClauses: {
    first: CoalescedClause;
    amount: number | undefined;
  }[] = [];
  for (const clause of run) {
    const merged = mergedClauses.find(
      (mergedClause) =>
        sameElementKind(mergedClause.first.kind, clause.kind) &&
        mergedClause.first.pending === clause.pending,
    );
    if (merged === undefined) {
      mergedClauses.push({ first: clause, amount: clause.amount });
    } else if (clause.amount !== undefined) {
      merged.amount = (merged.amount ?? 0) + clause.amount;
    }
  }
  const line = mergedClauses
    .map(({ first, amount }) => first.phrase(amount, style))
    .join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
