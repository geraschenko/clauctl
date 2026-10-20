import type {
  CoalescedClause,
  RenderableElement,
} from "../view/element-view/index.ts";

export interface ClauseSlot {
  readonly kind: "clause";
  readonly clause: CoalescedClause;
}

export interface PendingCallSlot {
  readonly kind: "pendingCall";
  readonly toolCallId: string;
  readonly element: RenderableElement;
}

/** Lines that would print as their own block, held while an earlier
 *  coalesced call of the run waits on its result. In practice parallel
 *  tool calls at mixed levels (a later non-coalesced call, its result, or
 *  a failed coalesced call with its result) and header-less records
 *  (controls). Slots with one `blockId` print as one block. */
export interface HeldLinesSlot {
  readonly kind: "lines";
  readonly header: string | undefined;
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
