/** The shape every block view renders to, at any `ShownLevel`. */

import type { MarkdownTheme } from "@earendil-works/pi-tui";
import type { Style } from "../style/index.ts";
import type { ElementKind } from "./element-kind.ts";

/** An element view's rendering at `level`: the level asked for, or a
 *  higher one when the view declines (never lower). Finished lines, wrapped
 *  or cut to the context's width, without a gutter; a summary (a call's
 *  line, `Thought for N tokens`) is the first line, the stop mark begins
 *  it. */
export type ElementRendering =
  | { readonly level: "coalesced"; readonly coalescedClause: CoalescedClause }
  | { readonly level: "one-line"; readonly lines: readonly [string] }
  | {
      readonly level: "collapsed" | "expanded";
      readonly lines: readonly string[];
    };

/** A rendering with lines: every level but coalesced. */
export type LinesRendering = Exclude<ElementRendering, { level: "coalesced" }>;

/** A view's contribution to a coalesced line. The host merges a run's
 *  clauses of equal `kind` and `pending` by adding their amounts and
 *  phrasing the sum with the first clause's phrase, in order of first
 *  appearance. A tool's amount is 1 (`read 2 files`); thinking's is its
 *  seconds, undefined without a duration (`Thought`), or its message's
 *  thinking tokens under the message's `amountKey`; a sum is undefined
 *  only when every amount is. */
export interface CoalescedClause {
  readonly kind: ElementKind;
  /** The element is still in progress (a call awaiting its result). */
  readonly pending: boolean;
  readonly amount: number | undefined;
  /** Amounts with equal keys count once in a merge (a message's thinking
   *  tokens, which each of its thinking blocks carries). */
  readonly amountKey?: string;
  readonly phrase: (amount: number | undefined, style: Style) => string;
}

/** Element-view-private: a part `renderTool` joins (the call, the
 *  result, a hook output), rendered without the expand hint.
 *  `nextLevelShowsMore`: the next level shows more, or the part cut. */
export interface PartRendering {
  readonly rendering: ElementRendering;
  readonly nextLevelShowsMore: boolean;
}

/** What a presentation decides about rendering besides the level. */
export interface PresentationContext {
  readonly style: Style;
  /** Columns left after the sink's gutter; views wrap or cut every line
   *  to it (below 1 counts as 1). */
  readonly width: number;
  /** Render markdown with it (the TUI); undefined prints it raw. */
  readonly markdownTheme: MarkdownTheme | undefined;
  /** OSC 8 links on a call's path (the TUI on a capable terminal). */
  readonly hyperlinks: boolean;
  /** Appended to the last line when the next level shows more or the
   *  view cut (the TUI's `ctrl+o to expand`); absent elsewhere. */
  readonly expandHint?: string;
}

export interface TextViewContext extends PresentationContext {
  /** A thinking block's duration (its entry's timestamp delta), phrased
   *  by its clause at "coalesced". */
  readonly thinkingSeconds?: number;
}

/** One line at every level, coalesced declining to one-line: the
 *  rendering of an element that is a single line. */
export function singleLineRendering(
  line: string,
  level: "coalesced" | "one-line" | "collapsed" | "expanded",
): ElementRendering {
  return level === "coalesced" || level === "one-line"
    ? { level: "one-line", lines: [line] }
    : { level, lines: [line] };
}
