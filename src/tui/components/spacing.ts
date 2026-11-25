// Spacing between transcript blocks: a block shown at collapsed or above
// carries a blank line above and below (`spacedBlock`); placers only join
// blocks (`joinBlocks`), so one-line and coalesced neighbours sit on
// consecutive lines. The level alone decides: no element kind is spaced
// at one-line; a kind that should stand apart takes collapsed in the
// presentation policy.

import type { Component } from "@earendil-works/pi-tui";

/** Lines that keep a blank line from their neighbours: one above, one
 *  below; none stays none. */
export function spacedBlock(lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : ["", ...lines, ""];
}

/** `component`'s lines as a `spacedBlock`. */
export function spacedComponent(component: Component): Component {
  return {
    render: (width) => spacedBlock(component.render(width)),
    invalidate: () => component.invalidate(),
  };
}

/** The blocks' lines in order; where two meet, two blank lines become
 *  one. A block's own lines are never merged. */
export function joinBlocks(blocks: readonly (readonly string[])[]): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    const meetBlank = lines.at(-1) === "" && block[0] === "";
    lines.push(...(meetBlank ? block.slice(1) : block));
  }
  return lines;
}
