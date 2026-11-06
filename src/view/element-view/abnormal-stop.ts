/** Abnormal stops: which stop reasons are abnormal, and the mark an
 *  element of such a message begins its rendering with. */

import { visibleWidth } from "@earendil-works/pi-tui";
import type { ApiMessageFacts } from "../element/index.ts";
import { clipToWidth, type Style } from "../style/index.ts";
import type { ElementRendering } from "./element-rendering.ts";

/** The message's stop reason when it is abnormal: any raw reason but the
 *  normal ones (`pause_turn` is a routine pause in a long server-tool
 *  turn, `compaction` the server's compaction stop); undefined for those,
 *  for null (live frames, interrupted messages:
 *  tests/sdk/api-message-facts.test.ts) and without a message. */
export function abnormalStopReason(
  apiMessageFacts: ApiMessageFacts | undefined,
): string | undefined {
  const stopReason = apiMessageFacts?.stopReason;
  return stopReason === undefined ||
    stopReason === null ||
    NORMAL_STOP_REASONS.has(stopReason)
    ? undefined
    : stopReason;
}

const NORMAL_STOP_REASONS: ReadonlySet<string> = new Set([
  "end_turn",
  "tool_use",
  "pause_turn",
  "compaction",
]);

/** `[max_tokens]`, red and bold, for a message that stopped abnormally. */
export function stopMarkOf(
  apiMessageFacts: ApiMessageFacts | undefined,
  style: Style,
): string | undefined {
  const reason = abnormalStopReason(apiMessageFacts);
  return reason === undefined
    ? undefined
    : style.error(style.bold(`[${reason}]`));
}

/** Columns the stop mark and its separating space take; 0 without one. */
export function stopMarkColumns(stopMark: string | undefined): number {
  return stopMark === undefined ? 0 : visibleWidth(stopMark) + 1;
}

/** The rendering begun with the stop mark: on its first line when that
 *  is a summary line (`firstLineIsSummary`, and always at one-line), else
 *  as a line of its own. The first line is cut back to `width`; at
 *  one-line render `width` less the mark's so nothing is lost. Coalesced
 *  carries no mark (an abnormal stop rises above it through
 *  `elementLevel`). */
export function withStopMark(
  rendering: ElementRendering,
  stopMark: string | undefined,
  firstLineIsSummary: boolean,
  width: number,
): ElementRendering {
  if (stopMark === undefined || rendering.level === "coalesced") {
    return rendering;
  }
  const [first, ...rest] = rendering.lines;
  if (rendering.level === "one-line") {
    return {
      level: "one-line",
      lines: [clipToWidth(`${stopMark} ${first ?? ""}`, width)],
    };
  }
  return {
    level: rendering.level,
    lines:
      firstLineIsSummary && first !== undefined
        ? [clipToWidth(`${stopMark} ${first}`, width), ...rest]
        : [stopMark, ...rendering.lines],
  };
}
