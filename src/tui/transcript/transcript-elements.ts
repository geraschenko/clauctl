import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  entryThinkingSeconds,
  trackTimestamps,
} from "../../core/session/record-time.ts";
import {
  type AssistantElement,
  assistantElements,
  type StreamingMessage,
  withoutBlankText,
} from "../../view/element/index.ts";
import { suppressNoResponse } from "./suppress-no-response.ts";
import { TimeTracker } from "./time-tracker.ts";
import type { AssistantFrame } from "./transcript-frames.ts";

/** Frames and streams as elements, with what the elements need from
 *  outside the frame: cwd and thinking time. A pending frame's thinking
 *  counts from the previous top-level query record (`TimeTracker`), an
 *  entry's from its parent entry. */
export class TranscriptElements {
  /** For header path abbreviation (per-tool views). */
  private cwd: string | undefined;
  private timeTracker = new TimeTracker();
  /** Every entry's timestamp, shown or not: the parent rule's input. */
  private readonly timestampMsByUuid = new Map<string, number>();

  /** An entry's timestamp and cwd (every entry, shown or not). */
  trackEntry(entry: SessionEntry): void {
    trackTimestamps(entry, this.timestampMsByUuid);
    if (typeof entry.cwd === "string") {
      this.cwd = entry.cwd;
    }
  }

  setCwd(cwd: string | undefined): void {
    this.cwd = cwd;
  }

  /** A top-level query record's time: the next pending frame's thinking
   *  counts from it. */
  stamp(timestampMs: number | undefined): void {
    this.timeTracker.stamp(timestampMs);
  }

  /** A query frame's elements (thinking seconds since the last stamp;
   *  none nested). */
  pendingFrameElements(frame: AssistantFrame): readonly AssistantElement[] {
    return this.finalizedElements(
      frame.betaMessage,
      frame.parentToolUseId === null
        ? this.timeTracker.secondsSincePrevious(frame.timestampMs)
        : undefined,
    );
  }

  /** An entry's assistant message's elements (thinking seconds since its
   *  parent entry; none when the parent was never seen). */
  entryFrameElements(
    betaMessage: BetaMessage,
    entry: SessionEntry,
  ): readonly AssistantElement[] {
    return this.finalizedElements(
      betaMessage,
      entryThinkingSeconds(entry, (uuid) => this.timestampMsByUuid.get(uuid)),
    );
  }

  /** A stream's elements: its thinking is still going. */
  streamElements(streamingMessage: StreamingMessage): AssistantElement[] {
    return withoutBlankText(
      assistantElements(streamingMessage.partial, {
        cwd: this.cwd,
        thinkingTime: { kind: "still-thinking" },
      }),
    );
  }

  clear(): void {
    this.timeTracker = new TimeTracker();
    this.timestampMsByUuid.clear();
  }

  private finalizedElements(
    betaMessage: BetaMessage,
    thinkingSeconds: number | undefined,
  ): readonly AssistantElement[] {
    return withoutBlankText(
      suppressNoResponse(
        assistantElements(betaMessage, {
          cwd: this.cwd,
          thinkingTime: { kind: "thought", seconds: thinkingSeconds },
        }),
      ),
    );
  }
}
