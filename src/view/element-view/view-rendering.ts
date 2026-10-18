/** The shape every block view renders to, at any `ShownLevel`. */

import type { Style } from "../style.ts";
import type { ElementKind } from "./element-kind.ts";

/** One block of a view's body. */
export interface ViewBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for a collapsed error result);
   *  "plain": unstyled, every line hanging (Edit's diff);
   *  "markdown": assistant text (the TUI renders it, format prints it);
   *  "thinking": thinking text (TUI: dim italic markdown). */
  readonly kind: "result" | "plain" | "markdown" | "thinking";
  /** A user's or assistant's words: sinks never cut its lines, at any
   *  level (the view still chooses what to include). */
  readonly isConversation?: true;
}

export interface ViewRendering<H> {
  readonly header: H;
  /** Empty at "one-line", and at "coalesced" with a clause. */
  readonly body: readonly ViewBlock[];
  /** At "coalesced": the element's clause. Absent when the view declines;
   *  header and body are then the level the view chose instead. */
  readonly coalescedClause?: CoalescedClause;
  /** Rendering at the next level up would show more; always false at
   *  "expanded". */
  readonly nextLevelShowsMore: boolean;
}

/** A view's contribution to a coalesced line. The host merges a run's
 *  clauses of equal `kind` by adding their amounts and phrasing the sum
 *  with the first clause's phrase, in order of first appearance. A
 *  tool's amount is 1 (`read 2 files`); thinking's is its seconds,
 *  undefined without a duration (`Thought`); a sum is undefined only when
 *  every amount is. */
export interface CoalescedClause {
  readonly kind: ElementKind;
  readonly amount: number | undefined;
  readonly phrase: (amount: number | undefined, style: Style) => string;
}

/** Text kinds: `header` is the one-line form, undefined above one-line
 *  (the body carries the text; no separate header line). */
export type TextRendering = ViewRendering<string | undefined>;

export interface TextViewContext {
  /** Bounds the one-line header's scan of the text. */
  readonly maxChars: number;
  /** A thinking block's duration (its entry's timestamp delta), phrased
   *  by its clause at "coalesced". */
  readonly thinkingSeconds?: number;
}
