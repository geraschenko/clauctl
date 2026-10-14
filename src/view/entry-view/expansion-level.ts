/** How much of an element is shown, one ladder from nothing to everything.
 *  "hidden": not shown. "coalesced": one clause in a line merged with its
 *  coalesced neighbours. "one-line": the header alone, body empty by
 *  convention (tree rows, the permission dialog). */
export type ExpansionLevel =
  "hidden" | "coalesced" | "one-line" | "collapsed" | "expanded";

/** Every block view's level: a host skips a hidden element instead of
 *  rendering it. */
export type ShownLevel = Exclude<ExpansionLevel, "hidden">;
