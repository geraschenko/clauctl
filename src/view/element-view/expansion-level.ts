/** How much of an element is shown, one ladder from nothing to everything.
 *  "hidden": not shown. "coalesced": one clause in a line merged with its
 *  coalesced neighbours. "one-line": one line (tree rows, the permission
 *  dialog). "collapsed": lines enough to recognize it. "expanded": all
 *  of it. */
export const EXPANSION_LEVELS = [
  "hidden",
  "coalesced",
  "one-line",
  "collapsed",
  "expanded",
] as const;

export type ExpansionLevel = (typeof EXPANSION_LEVELS)[number];

/** Every view's level: a host skips a hidden element instead of
 *  rendering it. */
export type ShownLevel = Exclude<ExpansionLevel, "hidden">;

/** The levels whose rendering is lines: every shown level above
 *  coalesced, which renders a clause. */
export type LinesLevel = Exclude<ShownLevel, "coalesced">;
