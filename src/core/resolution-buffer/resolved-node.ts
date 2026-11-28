import type { NodeId } from "../ids.ts";
import { eventStream } from "../agent-state/index.ts";
import type { AgentEvent, AgentState } from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";

/** A resolved node of a session, as one subscriber saw it. The variant
 *  says how much of the node the subscriber received:
 *  - `history`: only its entry, read from the session file.
 *  - `pendingAtSeed`: possibly not every event.
 *  - `subscription`: every event. */
export type ResolvedNode =
  HistoryResolvedNode | PendingAtSeedResolvedNode | SubscriptionResolvedNode;

/** The event each stream observed under one node (`eventOwnerNode`,
 *  `eventStream`). A node id is unique within a stream, so there is at
 *  most one per stream. */
export interface NodeEvents {
  readonly queryEvent?: AgentEvent;
  readonly sessionEvent?: AgentEvent;
}

/** One node's events, each under its stream. */
export function nodeEvents(events: readonly AgentEvent[]): NodeEvents {
  let nodeEvents: NodeEvents = {};
  for (const event of events) {
    const stream = eventStream(event);
    switch (stream) {
      case "query":
        nodeEvents = { ...nodeEvents, queryEvent: event };
        break;
      case "session":
        nodeEvents = { ...nodeEvents, sessionEvent: event };
        break;
    }
  }
  return nodeEvents;
}

/** A history entry whose node was resolved at the seed. It has no state:
 *  no step of this subscription resolved it. */
export interface HistoryResolvedNode {
  readonly kind: "history";
  readonly entry: SessionEntry;
}

/** A node that was pending in the seed's merge, on either stream. Events
 *  of it that went out before the subscribe are missing. */
export interface PendingAtSeedResolvedNode extends NodeEvents {
  readonly kind: "pendingAtSeed";
  readonly id: NodeId;
  /** The history entry the node owns (`entryOwnerNode`). A node has
   *  this or a `sessionEvent`, never both. */
  readonly historyEntry?: SessionEntry;
  /** The state of the step that resolved it. */
  readonly state: AgentState;
}

/** A node first observed after the seed: its events are every event of
 *  the node. */
export interface SubscriptionResolvedNode extends NodeEvents {
  readonly kind: "subscription";
  readonly id: NodeId;
  /** The state of the step that resolved it. */
  readonly state: AgentState;
}

/** The entry that renders a resolved node, when it has one: `entry`,
 *  `historyEntry`, or the entry of a `sessionEntry` session event. */
export function resolvedNodeEntry(
  resolvedNode: ResolvedNode,
): SessionEntry | undefined {
  switch (resolvedNode.kind) {
    case "history":
      return resolvedNode.entry;
    case "pendingAtSeed":
      return resolvedNode.historyEntry ?? sessionEventEntry(resolvedNode);
    case "subscription":
      return sessionEventEntry(resolvedNode);
  }
}

function sessionEventEntry({
  sessionEvent,
}: NodeEvents): SessionEntry | undefined {
  return sessionEvent?.kind === "sessionEntry" ? sessionEvent.entry : undefined;
}

/** The events observed under a resolved node. */
export function resolvedNodeEvents(
  resolvedNode: ResolvedNode,
): readonly AgentEvent[] {
  switch (resolvedNode.kind) {
    case "history":
      return [];
    case "pendingAtSeed":
    case "subscription":
      return [resolvedNode.queryEvent, resolvedNode.sessionEvent].filter(
        (event) => event !== undefined,
      );
  }
}
