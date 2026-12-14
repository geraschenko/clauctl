/** `format messages`' open run: its slots, which of them print now, and
 *  how they print. */

import type { Element, ToolElement } from "../view/element/index.ts";
import {
  type CoalescedShownElement,
  runSegments,
  type ShownElement,
  shownElement,
  shownOutsideRun,
  shownTool,
} from "../view/element-view/index.ts";
import { policyLevel } from "../view/presentation-policy/index.ts";
import { formatLines } from "./format-lines.ts";
import { runLine } from "./run-line.ts";
import type { Speaker } from "./speaker.ts";
import type { MessageFormatOptions } from "./types.ts";

/** A block of `format messages` output: its speaker and its body. */
export interface FormatBlock {
  readonly speaker: Speaker;
  readonly body: string;
}

/** A coalesced element: its clause joins a run; as a run's only clause
 *  it prints at one-line (`shownOutsideRun`). */
export interface ClauseSlot {
  readonly kind: "clause";
  readonly coalescedShownElement: CoalescedShownElement;
}

export interface PendingCallSlot {
  readonly kind: "pendingCall";
  readonly element: ToolElement;
  /** Its message's block, where its lines print if its view declines. */
  readonly blockId: number;
}

/** Lines that would print as their own block, held while an earlier
 *  coalesced call of the run waits on its result. In practice parallel
 *  tool calls at mixed levels (a later non-coalesced call, its result, or
 *  a failed coalesced call with its result) and controls. Slots with one
 *  `blockId` print as one block. */
export interface HeldLinesSlot {
  readonly kind: "lines";
  readonly speaker: Speaker;
  readonly body: string;
  readonly blockId: number;
  /** The call these lines printed while its result is still to come; its
   *  result is placed after them. */
  readonly awaitedResultCallId: string | undefined;
}

/** One slot of `MessageFormatter`'s open slots: a clause, a coalesced
 *  call awaiting its result (the view decides once the result is in), or
 *  held lines. */
export type RunSlot = ClauseSlot | PendingCallSlot | HeldLinesSlot;

export function holdsPendingCall(slots: readonly RunSlot[]): boolean {
  return slots.some((slot) => slot.kind === "pendingCall");
}

export interface SlotRelease {
  readonly released: readonly RunSlot[];
  readonly open: RunSlot[];
}

/** The slots that print now: the longest prefix ending at a lines slot,
 *  before the first pending call and, while one is pending, before the
 *  first lines slot awaiting its result. */
export function releaseSlots(slots: readonly RunSlot[]): SlotRelease {
  const hasPending = holdsPendingCall(slots);
  const firstHeld = slots.findIndex(
    (slot) =>
      slot.kind === "pendingCall" ||
      (hasPending &&
        slot.kind === "lines" &&
        slot.awaitedResultCallId !== undefined),
  );
  const free = firstHeld === -1 ? slots : slots.slice(0, firstHeld);
  const end = free.findLastIndex((slot) => slot.kind === "lines") + 1;
  return { released: slots.slice(0, end), open: slots.slice(end) };
}

/** The slots as blocks: a pending call gives what it renders at
 *  coalesced now; each run prints one assistant run line, a run of one
 *  clause its element at one-line; consecutive
 *  lines slots with one blockId and speaker print as one block. */
export function slotBlocks(
  slots: readonly RunSlot[],
  options: MessageFormatOptions,
): FormatBlock[] {
  const settled = slots.map((slot): ClauseSlot | HeldLinesSlot => {
    if (slot.kind !== "pendingCall") {
      return slot;
    }
    const shownCall = shownTool(slot.element, "coalesced", (kind) =>
      policyLevel(options.presentationPolicy, kind),
    );
    switch (shownCall.level) {
      case "coalesced":
        return { kind: "clause", coalescedShownElement: shownCall };
      case "one-line":
      case "collapsed":
      case "expanded":
        return {
          kind: "lines",
          speaker: "assistant",
          body: formatLines(shownCall, options.width).join("\n"),
          blockId: slot.blockId,
          awaitedResultCallId: undefined,
        };
    }
  });
  const groups: {
    speaker: Speaker;
    blockId: number | "run";
    lines: string[];
  }[] = [];
  const append = (
    speaker: Speaker,
    blockId: number | "run",
    line: string,
  ): void => {
    const last = groups.at(-1);
    if (last?.blockId === blockId && last.speaker === speaker) {
      last.lines.push(line);
    } else {
      groups.push({ speaker, blockId, lines: [line] });
    }
  };
  for (const segment of runSegments(
    settled,
    (slot): slot is ClauseSlot => slot.kind === "clause",
    (clauseSlot) => [clauseSlot.coalescedShownElement.clause],
  )) {
    switch (segment.kind) {
      case "run": {
        const [loneSlot] = segment.runItems;
        append(
          "assistant",
          "run",
          segment.run.length === 1 && loneSlot !== undefined
            ? formatLines(
                shownOutsideRun(loneSlot.coalescedShownElement, (kind) =>
                  policyLevel(options.presentationPolicy, kind),
                ),
                options.width,
              ).join("\n")
            : runLine(segment.run),
        );
        break;
      }
      case "item":
        if (segment.item.kind === "lines") {
          append(segment.item.speaker, segment.item.blockId, segment.item.body);
        }
        break;
    }
  }
  return groups.map(({ speaker, lines }) => ({
    speaker,
    body: lines.join("\n"),
  }));
}

/** The element at its `format messages` level: its policy level as
 *  `shownElement` decides it; undefined when hidden. */
export function messagesShownElement(
  element: Element,
  options: MessageFormatOptions,
): ShownElement | undefined {
  return shownElement(element, (kind) =>
    policyLevel(options.presentationPolicy, kind),
  );
}

/** An assistant message's elements at their policy levels: hidden or
 *  lineless adds nothing, a coalesced call a pending slot, a clause a
 *  clause slot, other lines an assistant lines slot in `blockId` (a
 *  call's awaiting its result). */
export function assistantSlots(
  elements: readonly Element[],
  blockId: number,
  options: MessageFormatOptions,
): RunSlot[] {
  return elements.flatMap((element): RunSlot[] => {
    const shownMessageElement = messagesShownElement(element, options);
    if (shownMessageElement === undefined) {
      return [];
    }
    if (shownMessageElement.level === "coalesced" && element.kind === "tool") {
      return [{ kind: "pendingCall", element, blockId }];
    }
    switch (shownMessageElement.level) {
      case "coalesced":
        return [{ kind: "clause", coalescedShownElement: shownMessageElement }];
      case "one-line":
      case "collapsed":
      case "expanded": {
        const lines = formatLines(shownMessageElement, options.width);
        return lines.length === 0
          ? []
          : [
              {
                kind: "lines",
                speaker: "assistant",
                body: lines.join("\n"),
                blockId,
                awaitedResultCallId:
                  element.kind === "tool" ? element.toolCallId : undefined,
              },
            ];
      }
    }
  });
}
