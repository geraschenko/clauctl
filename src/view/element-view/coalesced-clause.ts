/** What an element gives a coalesced run instead of lines. */

import type { Style } from "../style/index.ts";
import type { ElementKind } from "./element-kind.ts";

/** A view's contribution to a coalesced line. The host merges a run's
 *  clauses of equal `kind` and `pending` by adding their amounts and
 *  phrasing the sum with the first clause's phrase, in order of first
 *  appearance. A tool's amount is 1 (`read 2 files`); thinking's is its
 *  count's tokens, undefined while still thinking or behind its message's
 *  first shown thinking; a sum is undefined only when every amount is. */
export interface CoalescedClause {
  readonly kind: ElementKind;
  /** The element is still in progress (a call awaiting its result, a
   *  stream's thinking). */
  readonly pending: boolean;
  readonly amount: number | undefined;
  readonly phrase: (amount: number | undefined, style: Style) => string;
}
