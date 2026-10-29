/** The shape every block view renders to, at any `ShownLevel`. */

import type { Style } from "../style/index.ts";
import type { ElementKind } from "./element-kind.ts";

/** One block of a view's body. */
export interface ViewBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for a collapsed error result);
   *  "plain": unstyled, every line hanging (Edit's diff);
   *  "markdown": assistant text (the TUI renders it, format prints it);
   *  "thinking": thinking text (TUI: dim italic markdown);
   *  "hookContext": a hook's added context (TUI: grey, never an error
   *  result). */
  readonly kind: "result" | "plain" | "markdown" | "thinking" | "hookContext";
  /** A user's or assistant's words (allow feedback included): sinks never
   *  cut its lines, at any level (the view still chooses what to
   *  include). */
  readonly isConversation?: true;
}

/** An element view's rendering at `level`: the level asked for, or a
 *  higher one when the view declines (never lower). Each level carries
 *  only what it shows: a clause at coalesced, no body at one-line, and
 *  no `nextLevelShowsMore` at expanded. `nextLevelShowsMore`: rendering
 *  at the next level up would show more. */
export type ViewRendering<H> =
  | { readonly level: "coalesced"; readonly coalescedClause: CoalescedClause }
  | {
      readonly level: "one-line";
      readonly header: H;
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "collapsed";
      readonly header: H;
      readonly body: readonly ViewBlock[];
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "expanded";
      readonly header: H;
      readonly body: readonly ViewBlock[];
    };

/** A rendering's header; none at coalesced. */
export function renderingHeader<H>(rendering: ViewRendering<H>): H | undefined {
  return rendering.level === "coalesced" ? undefined : rendering.header;
}

/** A rendering's body blocks: none at coalesced and one-line. */
export function renderingBody(
  rendering: ViewRendering<unknown>,
): readonly ViewBlock[] {
  return rendering.level === "collapsed" || rendering.level === "expanded"
    ? rendering.body
    : [];
}

/** A rendering's `nextLevelShowsMore`; false at coalesced and expanded,
 *  which carry none. */
export function renderingNextLevelShowsMore(
  rendering: ViewRendering<unknown>,
): boolean {
  return rendering.level === "one-line" || rendering.level === "collapsed"
    ? rendering.nextLevelShowsMore
    : false;
}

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

/** Text kinds: `header` is the one-line form; above one-line it is
 *  undefined (the body carries the text), except thinking's summary, an
 *  abnormal stop's mark, and text that is all header (an interrupt
 *  marker, a compaction boundary, a control, an unclassified entry). */
export type TextRendering = ViewRendering<string | undefined>;

export interface TextViewContext {
  /** Bounds the one-line header's scan of the text. */
  readonly maxChars: number;
  /** A thinking block's duration (its entry's timestamp delta), phrased
   *  by its clause at "coalesced". */
  readonly thinkingSeconds?: number;
}
