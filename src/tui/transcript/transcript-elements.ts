import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  entryThinkingSeconds,
  trackTimestamps,
} from "../../core/session/record-time.ts";
import {
  type AssistantElement,
  assistantElements,
  type Element,
  entryElements,
  isAssistantElement,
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
  pendingFrameElements(
    betaMessage: BetaMessage,
    frame: AssistantFrame,
  ): readonly AssistantElement[] {
    return withoutBlankText(
      suppressNoResponse(
        assistantElements(betaMessage, {
          cwd: this.cwd,
          thinkingTime: {
            kind: "thought",
            seconds:
              frame.parentToolUseId === null
                ? this.timeTracker.secondsSincePrevious(frame.timestampMs)
                : undefined,
          },
        }),
      ),
    );
  }

  /** An entry's elements (`entryElements`, thinking seconds since its
   *  parent entry, none when the parent was never seen), shown as its
   *  frame is: a "No response requested." message and blank text go. */
  entryElements(
    entry: SessionEntry,
    callOf: (toolCallId: string) => ToolCall | undefined,
  ): readonly Element[] {
    const elements = entryElements(
      entry,
      entryThinkingSeconds(entry, (uuid) => this.timestampMsByUuid.get(uuid)),
      callOf,
    );
    return elements.every(isAssistantElement)
      ? withoutBlankText(suppressNoResponse(elements))
      : elements;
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
}
