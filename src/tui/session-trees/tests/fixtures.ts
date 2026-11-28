/**
 * Shared by the `SessionTrees` tests in this directory: hand-built
 * `history` and `subscription` nodes, the entries they carry, and the
 * one-shot trees the rolling ones are compared with. Ids are `entryIdN(n)`.
 */

import type { EntryId, NodeId, SessionId } from "../../../core/ids.ts";
import { subscriptionResolvedNode } from "../../../core/resolution-buffer/resolved-node-fixtures.ts";
import {
  entryEvent,
  SESSION_A,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import {
  freshSessionState,
  initialAgentState,
} from "../../../core/agent-state/index.ts";
import type { AgentEvent, AgentState } from "../../../core/protocol/index.ts";
import type { ResolvedNode } from "../../../core/resolution-buffer/index.ts";
import {
  assistantEntry,
  userEntry,
} from "../../../core/session/entry-fixtures.ts";
import { entriesById, type SessionEntry } from "../../../core/session/file.ts";
import { buildTree } from "../../../core/tree/build-tree.ts";
import {
  type ContextTree,
  toContextTree,
} from "../../../core/tree/context-tree.ts";
import {
  type DisplayTree,
  toDisplayTree,
} from "../../../core/tree/display-tree.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import { type SessionTree, SessionTrees } from "../session-trees.ts";

export const failOnInvalid = (message: string): never => {
  throw new Error(`unexpected onInvalid: ${message}`);
};

export function toolCallEntry(
  n: number,
  toolUseId: string,
  name: string,
  input: unknown,
  parent: number,
): SessionEntry {
  return {
    type: "assistant",
    uuid: entryIdN(n),
    parentUuid: entryIdN(parent),
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id: toolUseId, name, input }],
    },
  };
}

function preservingBoundaryEntry(
  n: number,
  params: { uuids: number[]; anchor: number; logicalParent: number },
): SessionEntry {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid: entryIdN(n),
    parentUuid: null,
    logicalParentUuid: entryIdN(params.logicalParent),
    compactMetadata: {
      trigger: "manual",
      preTokens: 1000,
      preservedMessages: {
        anchorUuid: entryIdN(params.anchor),
        uuids: params.uuids.map(entryIdN),
      },
    },
  };
}

function summaryEntry(n: number, text: string, boundary: number): SessionEntry {
  return {
    type: "user",
    uuid: entryIdN(n),
    isCompactSummary: true,
    parentUuid: entryIdN(boundary),
    message: { role: "user", content: text },
  };
}

/** Raw chain 1 → 2 → 3 → 4, then an up_to compaction preserving the first
 *  exchange: boundary(5) anchored at summary(6), relinking 2@5 → 3@5. */
export const ENTRIES = [
  userEntry(entryIdN(1), "hello world"),
  assistantEntry(entryIdN(2), "hi there", entryIdN(1)),
  userEntry(entryIdN(3), "second question", entryIdN(2)),
  assistantEntry(entryIdN(4), "answer two", entryIdN(3)),
  preservingBoundaryEntry(5, { uuids: [2, 3], anchor: 6, logicalParent: 4 }),
  summaryEntry(6, "summary text", 5),
];

/** The trees built from `entries` at once, by the builders the daemon uses. */
export function oneShotTrees(entries: SessionEntry[]): {
  byEntryId: Map<EntryId, SessionEntry>;
  contextTree: ContextTree;
  displayTree: DisplayTree;
} {
  const byEntryId = entriesById(entries);
  const fullTree = buildTree(entries, failOnInvalid);
  const contextTree = toContextTree(fullTree, byEntryId);
  return {
    byEntryId,
    contextTree,
    displayTree: toDisplayTree(fullTree, contextTree, byEntryId),
  };
}

/** A state holding exactly `sessionIds`: what a subscription node's state
 *  tells `SessionTrees` about which sessions remain. */
export function stateWith(...sessionIds: SessionId[]): AgentState {
  return {
    ...initialAgentState(),
    sessions: Object.fromEntries(
      sessionIds.map((sessionId) => [sessionId, freshSessionState()]),
    ),
  };
}

export const historyNode = (entry: SessionEntry): ResolvedNode => ({
  kind: "history",
  entry,
});

/** The node `id` resolved holding `events`, in `state`. */
export const subscriptionNode = (
  id: NodeId,
  events: readonly AgentEvent[],
  state: AgentState,
): ResolvedNode => subscriptionResolvedNode(id, events, state);

/** An entry's node as the buffer reports it when first observed after
 *  the seed. */
export const entryNode = (
  entry: SessionEntry,
  state: AgentState,
): ResolvedNode =>
  subscriptionNode(entry.uuid!, [entryEvent(entry, "none")], state);

/** SESSION_A's trees over `entries`, each applied as a history node. */
export function sessionTreeOver(entries: SessionEntry[]): {
  sessionTrees: SessionTrees;
  sessionTree: SessionTree;
} {
  const sessionTrees = new SessionTrees(failOnInvalid);
  for (const entry of entries) {
    sessionTrees.apply(SESSION_A, historyNode(entry));
  }
  return { sessionTrees, sessionTree: sessionTrees.get(SESSION_A)! };
}
