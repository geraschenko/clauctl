/** Resolved-node fixtures for tests of the buffer's consumers. */

import type { NodeId } from "../ids.ts";
import type { AgentEvent, AgentState } from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import {
  nodeEvents,
  resolvedNodeEvents,
  type ResolvedNode,
  type SubscriptionResolvedNode,
} from "./resolved-node.ts";

/** The history node of `entry`. */
export const historyResolvedNode = (entry: SessionEntry): ResolvedNode => ({
  kind: "history",
  entry,
});

/** The subscription node `id` holding `events`, resolved in `state`.
 *  Throws on two events of one stream: a node has at most one. */
export function subscriptionResolvedNode(
  id: NodeId,
  events: readonly AgentEvent[],
  state: AgentState,
): SubscriptionResolvedNode {
  const subscriptionResolvedNode: SubscriptionResolvedNode = {
    kind: "subscription",
    id,
    ...nodeEvents(events),
    state,
  };
  const slotCount = resolvedNodeEvents(subscriptionResolvedNode).length;
  if (slotCount !== events.length) {
    throw new Error(`${id}: ${events.length} events on ${slotCount} streams`);
  }
  return subscriptionResolvedNode;
}
