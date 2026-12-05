import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  type AssistantElement,
  assistantElements,
  type StreamingMessage,
  withoutBlankText,
} from "../../view/element/index.ts";
import { suppressNoResponse } from "./suppress-no-response.ts";
import { TimeTracker } from "./time-tracker.ts";
import type { AssistantNode } from "./transcript-nodes.ts";

/** Frames and streams as elements, with what the elements need from
 *  outside the frame: cwd and thinking time. A pending frame's thinking
 *  counts from the previous top-level query record (`TimeTracker`).
 *  Entries become elements in the view's `TranscriptElements`. */
export class FrameElements {
  /** For header path abbreviation (per-tool views). */
  private cwd: string | undefined;
  private timeTracker = new TimeTracker();

  /** An entry's cwd (every entry, shown or not). */
  trackEntry(entry: SessionEntry): void {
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
    assistantNode: AssistantNode,
  ): readonly AssistantElement[] {
    return withoutBlankText(
      suppressNoResponse(
        assistantElements(betaMessage, {
          cwd: this.cwd,
          thinkingTime: {
            kind: "thought",
            seconds:
              assistantNode.parentToolUseId === null
                ? this.timeTracker.secondsSincePrevious(
                    assistantNode.timestampMs,
                  )
                : undefined,
          },
        }),
      ),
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
  }
}
