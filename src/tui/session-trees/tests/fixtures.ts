/**
 * Shared by the `SessionTrees` tests in this directory: hand-built
 * `history` and `subscription` nodes, the entries they carry, and the
 * one-shot trees the rolling ones are compared with. Ids are `entryIdN(n)`.
 */

import type { EntryId, SessionId } from "../../../core/ids.ts";
import {
  historyResolvedNode,
  subscriptionResolvedNode,
} from "../../../core/resolution-buffer/resolved-node-fixtures.ts";
import {
  entryEvent,
  SESSION_ID_A,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import {
  freshSessionState,
  initialAgentState,
} from "../../../core/agent-state/index.ts";
import type { AgentState } from "../../../core/protocol/index.ts";
import type { ResolvedNode } from "../../../core/resolution-buffer/index.ts";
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
import { failOnInvalid } from "../../../core/tree/build-tree-fixtures.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../../../core/session/entry-fixtures.ts";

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

/** Raw chain 1 → 2 → 3 → 4, then an up_to compaction preserving the first
 *  exchange: boundary(5) anchored at summary(6), relinking 2@5 → 3@5. */
export const ENTRIES = [
  userEntry({ uuid: entryIdN(1), text: "hello world" }),
  assistantEntry({
    uuid: entryIdN(2),
    text: "hi there",
    parentUuid: entryIdN(1),
  }),
  userEntry({
    uuid: entryIdN(3),
    text: "second question",
    parentUuid: entryIdN(2),
  }),
  assistantEntry({
    uuid: entryIdN(4),
    text: "answer two",
    parentUuid: entryIdN(3),
  }),
  boundaryEntry({
    uuid: entryIdN(5),
    logicalParentUuid: entryIdN(4),
    anchorUuid: entryIdN(6),
    preservedUuids: [2, 3].map(entryIdN),
  }),
  summaryEntry({
    uuid: entryIdN(6),
    text: "summary text",
    parentUuid: entryIdN(5),
  }),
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

/** An entry's node as the buffer reports it when first observed after
 *  the seed. */
export const entryNode = (
  entry: SessionEntry,
  state: AgentState,
): ResolvedNode =>
  subscriptionResolvedNode(entry.uuid!, [entryEvent(entry, "none")], state);

/** SESSION_ID_A's trees over `entries`, each applied as a history node. */
export function sessionTreeOver(entries: SessionEntry[]): {
  sessionTrees: SessionTrees;
  sessionTree: SessionTree;
} {
  const sessionTrees = new SessionTrees(failOnInvalid);
  for (const entry of entries) {
    sessionTrees.apply(SESSION_ID_A, historyResolvedNode(entry));
  }
  return { sessionTrees, sessionTree: sessionTrees.get(SESSION_ID_A)! };
}
