/**
 * The harness of the `ResolutionBuffer` tests in this directory. `Harness`
 * plays the protocol client. It is built from a seed state and its history
 * entries. It folds each delivered event through the real `nextAgentState`
 * and hands the buffer the event with its state. Events and entries come
 * from the fixture modules (agent-event-fixtures.ts, entry-fixtures.ts).
 * Events are compared by content, so a reported node holds the very events
 * delivered.
 */

import { sessionStartNodeId, type NodeId, type SessionId } from "../../ids.ts";
import assert from "node:assert/strict";
import {
  fileChanged,
  init,
  queueEvent,
  scanComplete,
  SESSION_ID_A,
  SCAN_COMPLETE_NODE_ID,
  INIT_NODE_ID,
} from "../../agent-state/agent-event-fixtures.ts";
import { nodeIdN } from "../../id-fixtures.ts";
import { nextAgentState } from "../../agent-state/index.ts";
import type { AgentEvent, AgentState } from "../../protocol/index.ts";
import type { SessionEntry } from "../../session/file.ts";
import { ResolutionBuffer } from "../resolution-buffer.ts";
import {
  nodeEvents,
  type PendingAtSeedResolvedNode,
  type ResolvedNode,
  type SubscriptionResolvedNode,
} from "../resolved-node.ts";

type WithoutState<Node> = Node extends unknown ? Omit<Node, "state"> : never;

/** A reported node under its session, without its state: what the tests
 *  compare. */
export type ReportedNode = WithoutState<ResolvedNode> & {
  sessionId: SessionId;
};

export const historyNode = (
  sessionId: SessionId,
  entry: SessionEntry,
): ReportedNode => ({
  sessionId,
  kind: "history",
  entry,
});
/** A node pending at the seed, with its history entry (when it owns one)
 *  and the events delivered under it. */
export const pendingAtSeedNode = (
  sessionId: SessionId,
  id: NodeId,
  historyEntry: SessionEntry | undefined,
  ...events: AgentEvent[]
): ReportedNode => ({
  sessionId,
  kind: "pendingAtSeed",
  id,
  ...(historyEntry !== undefined && { historyEntry }),
  ...nodeEvents(events),
});
export const subscriptionNode = (
  sessionId: SessionId,
  id: NodeId,
  ...events: AgentEvent[]
): ReportedNode => ({
  sessionId,
  kind: "subscription",
  id,
  ...nodeEvents(events),
});

/** Starts as a subscriber does: a buffer over `seed` and its history
 *  entries. */
export class Harness {
  state: AgentState;
  /** Every reported node, in order. */
  readonly nodes: [SessionId, ResolvedNode][] = [];
  readonly invalid: string[] = [];
  readonly buffer: ResolutionBuffer;

  constructor(seed: AgentState, historyEntries: readonly SessionEntry[]) {
    this.state = seed;
    this.buffer = new ResolutionBuffer(
      seed,
      historyEntries,
      (sessionId, resolvedNode) => {
        this.nodes.push([sessionId, resolvedNode]);
      },
      (message) => {
        this.invalid.push(message);
      },
    );
  }

  deliver(...events: AgentEvent[]): void {
    for (const event of events) {
      this.state = nextAgentState(this.state, event);
      this.buffer.observe(event, this.state);
    }
  }

  get reportedNodes(): ReportedNode[] {
    return this.nodes.map(([sessionId, resolvedNode]): ReportedNode => {
      switch (resolvedNode.kind) {
        case "history":
          return { sessionId, ...resolvedNode };
        case "pendingAtSeed":
        case "subscription": {
          const { state: _state, ...reportedNode } = resolvedNode;
          return { sessionId, ...reportedNode };
        }
      }
    });
  }

  /** The node `id` reported since the seed, which must be reported once. */
  resolvedNode(
    id: NodeId,
  ): PendingAtSeedResolvedNode | SubscriptionResolvedNode {
    const matchingNodes = this.nodes.flatMap(([, resolvedNode]) =>
      resolvedNode.kind !== "history" && resolvedNode.id === id
        ? [resolvedNode]
        : [],
    );
    assert.equal(
      matchingNodes.length,
      1,
      `${id} reported ${matchingNodes.length} times`,
    );
    return matchingNodes[0]!;
  }
}

/** What following SESSION_ID_A's file resolves, in order: the session's start
 *  node, then the scan's node. The start node is pending at the seed:
 *  `query` announced the session before the seed, so the buffer never
 *  gets its `querySessionChanged`, and `sessionFileChanged` resolves it. */
export const fileOpenedA: ReportedNode[] = [
  pendingAtSeedNode(
    SESSION_ID_A,
    sessionStartNodeId(SESSION_ID_A),
    undefined,
    fileChanged(SESSION_ID_A),
  ),
  subscriptionNode(SESSION_ID_A, SCAN_COMPLETE_NODE_ID, scanComplete),
];
/** `init`'s node, resolved in its own step when nothing pends ahead. */
export const initResolvedA = subscriptionNode(SESSION_ID_A, INIT_NODE_ID, init);
/** `queueEvent(n)`'s node, likewise. */
export const queuedResolvedA = (n: number, text: string): ReportedNode =>
  subscriptionNode(SESSION_ID_A, nodeIdN(n), queueEvent(n, { text }));
