/** The expand hint's placement: appended to the last line drawn for an
 *  element, after cutting that line so both fit the width. */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

/** Narrower than the hint plus this many columns → no hint (Q9 of
 *  docs/specs/presentation-policy/stage-1.5-level-aware-views.md). */
const MIN_EXTRA_COLUMNS = 4;

/** Whether `width` has room for `hint` at all. */
export function hintFits(hint: string, width: number): boolean {
  return width >= visibleWidth(hint) + MIN_EXTRA_COLUMNS;
}

/** `lines` with `hint` after the last one, never adding a line; no hint
 *  unless `hintFits`. Where the two don't fit, `mayCut` cuts the line's
 *  end (a clipped summary); otherwise (conversation text, never cut) the
 *  hint is cut, ending in `…`, or dropped when no part of it fits. */
export function withExpandHint(
  lines: readonly string[],
  hint: string | undefined,
  width: number,
  mayCut: boolean,
): string[] {
  const last = lines.at(-1);
  if (hint === undefined || last === undefined) {
    return [...lines];
  }
  if (!hintFits(hint, width)) {
    return [...lines];
  }
  const room = width - visibleWidth(hint) - 1;
  if (visibleWidth(last) <= room) {
    return [...lines.slice(0, -1), `${last} ${hint}`];
  }
  if (mayCut) {
    return [
      ...lines.slice(0, -1),
      `${truncateToWidth(last, room, "…")} ${hint}`,
    ];
  }
  const hintRoom = width - visibleWidth(last) - 1;
  return hintRoom < 2
    ? [...lines]
    : [
        ...lines.slice(0, -1),
        `${last} ${truncateToWidth(hint, hintRoom, "…")}`,
      ];
}
