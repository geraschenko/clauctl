import { Text } from "@earendil-works/pi-tui";
import {
  type CoalescedRun,
  coalescedLine,
} from "../../view/element-view/index.ts";
import { ANSI_STYLE, withExpandHint } from "../../view/style/index.ts";

/**
 * One run as a single line — "Thought for 120 tokens, read 2 files, searched
 * for 1 pattern (ctrl+o to expand)" — grey with bold numbers, first letter
 * capitalized.
 */
export function coalescedRunLines(
  run: CoalescedRun,
  hint: string | undefined,
  width: number,
): readonly string[] {
  const line = coalescedLine(run, ANSI_STYLE);
  // The hint is cut into the line rather than wrapped below it; Text's
  // one-column side padding and the leading space leave width - 3.
  const [lineWithHint = line] = withExpandHint([line], hint, width - 3, true);
  return new Text(` ${ANSI_STYLE.grey(lineWithHint)}`, 1, 0).render(width);
}
