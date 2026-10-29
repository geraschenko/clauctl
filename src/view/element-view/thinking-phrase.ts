/** How thinking is named in one-line and coalesced summaries. */

import type { Style } from "../style/index.ts";

/** Whole seconds for a "Thought for Ns" phrase, as claude 2.1.258 shows
 *  them: floored, with a 1s minimum for sub-second durations (observed in
 *  parity captures; all multi-second durations matched the floor). */
export function displayThinkingSeconds(seconds: number): number {
  return Math.max(1, Math.floor(seconds));
}

/** The coalesced thinking clause's phrase: "Thought", or "Thought for
 *  Ns" with N bold. */
export function thinkingPhrase(
  seconds: number | undefined,
  style: Style,
): string {
  return seconds === undefined
    ? "Thought"
    : `Thought for ${style.bold(`${displayThinkingSeconds(seconds)}s`)}`;
}

/** A thinking rendering's header as a labelled summary part:
 *  "[thinking] hmm", or "[thinking]" when there is no header text. */
export function thinkingSummary(header: string | undefined): string {
  return header === undefined || header === ""
    ? "[thinking]"
    : `[thinking] ${header}`;
}
