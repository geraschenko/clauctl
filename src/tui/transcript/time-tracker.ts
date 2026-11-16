import { secondsSince } from "../../core/session/record-time.ts";

/**
 * The previous top-level entry's time, for thinking durations. Claude's
 * session-file rule (validated empirically): a thinking message's duration
 * is its timestamp minus the previous entry's timestamp; live messages
 * carry no timestamp, so arrival time — the same clock the CLI stamps
 * entries with — stands in (an `atMs` of undefined).
 */
export class TimeTracker {
  private lastEntryAtMs: number | undefined;

  /** Seconds from the previous entry to `atMs`; undefined with no
   *  previous entry or when time ran backwards. */
  secondsSincePrevious(atMs: number | undefined): number | undefined {
    return secondsSince(this.lastEntryAtMs, atMs ?? Date.now());
  }

  /** Monotonic: a message's second arrival (its entry after its frame, or
   *  the reverse) must not move the baseline back behind a later entry.
   *  A frame without a timestamp stamps arrival time, so a delta across a
   *  rebuild measures the replay, not the session. */
  stamp(atMs: number | undefined): void {
    const at = atMs ?? Date.now();
    this.lastEntryAtMs = Math.max(this.lastEntryAtMs ?? at, at);
  }
}
