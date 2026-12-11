/**
 * The notices a transcript rebuild must not lose: those the user has not
 * acknowledged (docs/session-views.md, "Unacknowledged notices").
 */

import type { TrackerAnomalyEvent } from "../../core/protocol/index.ts";
import { eventNotices } from "../../view/element/index.ts";
import type { Transcript } from "../transcript/index.ts";

/** A notice the user has not acknowledged: every transcript rebuild draws
 *  it again, at the bottom. */
export type UnacknowledgedNotice =
  | { kind: "trackerAnomaly"; event: TrackerAnomalyEvent }
  | { kind: "startupWarning"; text: string };

/** Draws `unacknowledgedNotice` at the bottom of `transcript`: below the
 *  pending items, joining the resolved part when they do. */
export function drawUnacknowledgedNotice(
  transcript: Transcript,
  unacknowledgedNotice: UnacknowledgedNotice,
): void {
  switch (unacknowledgedNotice.kind) {
    case "trackerAnomaly":
      transcript.addNotices(
        eventNotices(unacknowledgedNotice.event),
        undefined,
      );
      break;
    case "startupWarning":
      transcript.addBanner({
        text: unacknowledgedNotice.text,
        color: "warning",
      });
      break;
  }
}
