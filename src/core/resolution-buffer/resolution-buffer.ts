/** Pairs each merge node with the events observed under it, so a renderer
 *  gets a session's transcript as resolved nodes in order
 *  (docs/stream-merging.md;
 *  docs/specs/presentation-policy/elements-as-data/step-6a-subscribe-with-history.md).
 *  The merge itself (stream-merge.ts) holds ids, never payloads. */

import { sessionIdKeys, type NodeId, type SessionId } from "../ids.ts";
import { eventStream, observedSessions } from "../agent-state/index.ts";
import {
  type AgentEvent,
  type AgentState,
  entryOwnerNode,
  eventOwnerNode,
} from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import { pendingIds } from "../stream-merge.ts";
import type { OnInvalid } from "../tree/build-tree.ts";
import { nodeEvents, type ResolvedNode } from "./resolved-node.ts";

export type OnResolvedNode = (
  sessionId: SessionId,
  resolvedNode: ResolvedNode,
) => void;

/** What the buffer holds of one session's unresolved nodes. */
interface PendingNodes {
  /** The nodes pending in the seed's merge that are not reported yet. A
   *  node seen only on `session` stays here after a same-file rescan,
   *  because the merge drops it without resolving it. */
  readonly nodesPendingAtSeed: Set<NodeId>;
  /** History entries whose owner node pended at the seed. */
  readonly heldHistoryEntries: Map<NodeId, SessionEntry>;
  /** The events observed since the seed whose node is not reported yet,
   *  in arrival order. */
  pendingEvents: readonly AgentEvent[];
}

/** Turns a subscriber's seed, history entries and events into resolved
 *  nodes, each session's in transcript order. */
export class ResolutionBuffer {
  private readonly pendingNodesBySession = new Map<SessionId, PendingNodes>();
  private readonly onResolvedNode: OnResolvedNode;
  private readonly onInvalid: OnInvalid;

  /** `seed` is the state that the observed events continue from.
   *  `historyEntries` are the entries it came with. A subscriber without
   *  history, such as an events JSONL replay, passes none.
   *
   *  The constructor calls `onResolvedNode` for each history entry whose
   *  node the seed has resolved, in file order, under
   *  `seed.fileSessionId`. It holds the other entries until their nodes
   *  resolve. */
  constructor(
    seed: AgentState,
    historyEntries: readonly SessionEntry[],
    onResolvedNode: OnResolvedNode,
    onInvalid: OnInvalid,
  ) {
    this.onResolvedNode = onResolvedNode;
    this.onInvalid = onInvalid;
    for (const sessionId of sessionIdKeys(seed.sessions)) {
      const session = seed.sessions[sessionId]!;
      const { nodesPendingAtSeed } = this.pendingNodesFor(sessionId);
      for (const stream of ["query", "session"] as const) {
        for (const nodeId of pendingIds(session.merge, stream)) {
          nodesPendingAtSeed.add(nodeId);
        }
      }
    }
    const { fileSessionId } = seed;
    if (fileSessionId === undefined) {
      return;
    }
    // The fold creates the file session's state when it starts tracking
    // the file, so its pending nodes were marked above.
    const { nodesPendingAtSeed, heldHistoryEntries } =
      this.pendingNodesFor(fileSessionId);
    for (const entry of historyEntries) {
      const ownerNode = entryOwnerNode(entry);
      if (ownerNode !== undefined && nodesPendingAtSeed.has(ownerNode)) {
        const heldHistoryEntry = heldHistoryEntries.get(ownerNode);
        if (heldHistoryEntry !== undefined) {
          onInvalid(
            `${ownerNode} owns two history entries: ${heldHistoryEntry.uuid} and ${entry.uuid}`,
          );
        }
        heldHistoryEntries.set(ownerNode, entry);
      } else {
        onResolvedNode(fileSessionId, { kind: "history", entry });
      }
    }
  }

  /** Takes every event after the seed, in order, with the state the
   *  protocol client folded it to. Calls `onResolvedNode` for each node
   *  that step resolved. */
  observe(event: AgentEvent, state: AgentState): void {
    this.record(event, state);
    for (const sessionId of sessionIdKeys(state.sessions)) {
      const session = state.sessions[sessionId]!;
      for (const node of session.resolvedNodes) {
        this.report(sessionId, node.id, state);
      }
    }
    for (const sessionId of this.pendingNodesBySession.keys()) {
      if (!(sessionId in state.sessions)) {
        this.pendingNodesBySession.delete(sessionId);
      }
    }
  }

  /** The session's observed events whose node is not reported yet, in
   *  arrival order. */
  pendingEvents(sessionId: SessionId): readonly AgentEvent[] {
    return this.pendingNodesBySession.get(sessionId)?.pendingEvents ?? [];
  }

  private record(event: AgentEvent, state: AgentState): void {
    const nodeId = eventOwnerNode(event);
    for (const sessionId of observedSessions(state, event)) {
      if (!state.sessions[sessionId]?.observedNodes.includes(nodeId)) {
        // The fold refused the observation and reported an anomaly.
        continue;
      }
      const pendingNodes = this.pendingNodesFor(sessionId);
      if (event.kind === "sessionFileChanged") {
        forgetSessionStream(pendingNodes);
      }
      pendingNodes.pendingEvents = [...pendingNodes.pendingEvents, event];
    }
  }

  private report(
    sessionId: SessionId,
    nodeId: NodeId,
    state: AgentState,
  ): void {
    const pendingNodes = this.pendingNodesFor(sessionId);
    const thisNodesEvents: AgentEvent[] = [];
    const otherNodesEvents: AgentEvent[] = [];
    for (const event of pendingNodes.pendingEvents) {
      (eventOwnerNode(event) === nodeId
        ? thisNodesEvents
        : otherNodesEvents
      ).push(event);
    }
    pendingNodes.pendingEvents = otherNodesEvents;
    const wasPendingAtSeed = pendingNodes.nodesPendingAtSeed.delete(nodeId);
    if (wasPendingAtSeed) {
      const historyEntry = pendingNodes.heldHistoryEntries.get(nodeId);
      pendingNodes.heldHistoryEntries.delete(nodeId);
      this.onResolvedNode(sessionId, {
        kind: "pendingAtSeed",
        id: nodeId,
        ...(historyEntry !== undefined && { historyEntry }),
        ...nodeEvents(thisNodesEvents),
        state,
      });
      return;
    }
    this.onResolvedNode(sessionId, {
      kind: "subscription",
      id: nodeId,
      ...nodeEvents(thisNodesEvents),
      state,
    });
  }

  private pendingNodesFor(sessionId: SessionId): PendingNodes {
    let pendingNodes = this.pendingNodesBySession.get(sessionId);
    if (pendingNodes === undefined) {
      pendingNodes = {
        nodesPendingAtSeed: new Set(),
        heldHistoryEntries: new Map(),
        pendingEvents: [],
      };
      this.pendingNodesBySession.set(sessionId, pendingNodes);
    }
    return pendingNodes;
  }
}

/** Drops what the `session` stream contributed: the held history entries
 *  and the pending session events. Query events stay pending. After a
 *  `sessionFileChanged` the session's merge starts over and the file
 *  emits every entry again as an event, so keeping the earlier ones
 *  would report them twice. */
function forgetSessionStream(pendingNodes: PendingNodes): void {
  pendingNodes.heldHistoryEntries.clear();
  pendingNodes.pendingEvents = pendingNodes.pendingEvents.filter(
    (event) => eventStream(event) === "query",
  );
}
