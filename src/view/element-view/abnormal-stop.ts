/** Abnormal stops: which stop reasons are abnormal, and the mark an
 *  element of such a message begins its header with. */

import type { ApiMessageFacts } from "../element/index.ts";
import type { Style } from "../style/index.ts";
import type { TextRendering } from "./view-rendering.ts";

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

interface StopMark {
  readonly text: string;
  /** Columns the mark and its separating space take. */
  readonly width: number;
}

/** `[max_tokens]`, red and bold, for a message that stopped abnormally. */
export function stopMarkOf(
  apiMessageFacts: ApiMessageFacts | undefined,
  style: Style,
): StopMark | undefined {
  const reason = abnormalStopReason(apiMessageFacts);
  return reason === undefined
    ? undefined
    : {
        text: style.error(style.bold(`[${reason}]`)),
        width: reason.length + 3,
      };
}

/** The rendering's header begun with the stop mark: the mark alone where
 *  the level has no header. Coalesced carries no header (an abnormal stop
 *  rises above it through `elementLevel`). */
export function withStopMark(
  rendering: TextRendering,
  apiMessageFacts: ApiMessageFacts,
  style: Style,
): TextRendering {
  const stopMark = stopMarkOf(apiMessageFacts, style);
  if (stopMark === undefined || rendering.level === "coalesced") {
    return rendering;
  }
  const header =
    rendering.header === undefined || rendering.header === ""
      ? stopMark.text
      : `${stopMark.text} ${rendering.header}`;
  return { ...rendering, header };
}
