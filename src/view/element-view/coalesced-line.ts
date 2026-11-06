import type { Style } from "../style/index.ts";
import { sameElementKind } from "./element-kind.ts";
import type { CoalescedClause } from "./element-rendering.ts";

/** A run's clauses: a run has at least one. */
export type CoalescedRun = readonly [CoalescedClause, ...CoalescedClause[]];

/** A run's clauses merged (see CoalescedClause), joined by ", ", first
 *  letter capitalized. */
export function coalescedLine(run: CoalescedRun, style: Style): string {
  const mergedClauses: {
    first: CoalescedClause;
    amount: number | undefined;
    countedKeys: Set<string>;
  }[] = [];
  for (const clause of run) {
    const mergedClause = mergedClauses.find(
      (candidate) =>
        sameElementKind(candidate.first.kind, clause.kind) &&
        candidate.first.pending === clause.pending,
    );
    if (mergedClause === undefined) {
      mergedClauses.push({
        first: clause,
        amount: clause.amount,
        countedKeys: new Set(
          clause.amountKey === undefined ? [] : [clause.amountKey],
        ),
      });
      continue;
    }
    if (clause.amountKey !== undefined) {
      if (mergedClause.countedKeys.has(clause.amountKey)) {
        continue;
      }
      mergedClause.countedKeys.add(clause.amountKey);
    }
    if (clause.amount !== undefined) {
      mergedClause.amount = (mergedClause.amount ?? 0) + clause.amount;
    }
  }
  const line = mergedClauses
    .map(({ first, amount }) => first.phrase(amount, style))
    .join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
