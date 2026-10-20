import {
  type CoalescedRun,
  coalescedLine,
} from "../view/element-view/index.ts";
import { PLAIN_STYLE } from "../view/style.ts";

/** A coalesced run as `format` prints it. */
export function runLine(run: CoalescedRun): string {
  return `[${coalescedLine(run, PLAIN_STYLE)}]`;
}
