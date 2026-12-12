import type { EntryId, NodeId } from "../ids.ts";
import type { NonNullableUsage } from "@anthropic-ai/claude-agent-sdk";
import type { MergeState, Resolved } from "../stream-merge.ts";
import type { TreeNodeRef } from "../tree/nodes.ts";
import type { SessionTotals } from "./session-totals.ts";

export type MergeStream = "query" | "session";

/** The fold's view of one session: the merge of its query stream and its
 *  file, and what has been observed on it. Fields that mirror a top-level
 *  `AgentState` field (`model`) are observed evidence; the top-level one is
 *  the prediction for the next query. */
export interface SessionState {
  readonly merge: MergeState<NodeId, MergeStream>;
  /** The context tree's leaf, folded from sessionEntry.leaf; null before
   *  any entry and after a wipe. */
  readonly treeLeaf: TreeNodeRef | null;
  /** The last leaf-eligible query observation still pending on `query`;
   *  null once the log has it. */
  readonly pendingLeaf: EntryId | null;
  /** Boundaries whose preserved blocks are deferred behind anchors not
   *  yet in the log; the session tracker is incomplete while non-empty. */
  readonly awaitingAnchors: readonly EntryId[];
  /** Usage/model observed on the last assistant message of the context
   *  (from the query stream while unsettled, from the file once settled). */
  readonly lastUsage?: NonNullableUsage;
  readonly model?: string;
  /** The session's totals as last reported by a result frame of the
   *  query or by a `cost-state` entry. An entry on an unsettled file
   *  counts only when its total is higher. Absent before either
   *  arrives. */
  readonly sessionTotals?: SessionTotals;
  /** When the session's prompt cache is expected to expire, in epoch
   *  ms: `entryCacheExpiryEstimateMs` of the last entry of the file
   *  that gave one. An estimate, not a promise
   *  (docs/derisk/cache-lifetime/FINDINGS.md). Absent until such an
   *  entry arrives. */
  readonly cacheExpiryEstimateMs?: number;
  /** While true, session observations are excluded from `query`: the
   *  scan has not yet met an id the query stream reported. */
  readonly scanExcluded: boolean;
  /** Unresolved merge nodes whose other stream may skip them (a first
   *  observation classified `possible`): their skip is no head-mismatch. */
  readonly skipTolerated: readonly NodeId[];
  /** Ids resolved by every observation of the fold step that produced
   *  this state, in resolution order; empty on every other state (like
   *  `AgentState.anomaly`, it describes the event just folded). */
  readonly resolvedNodes: readonly Resolved<NodeId, MergeStream>[];
  /** The nodes of the event just folded that the merge took on the
   *  event's stream, in `eventNodes` order; empty on every other state,
   *  like `resolvedNodes`. A refused observation (reported as an anomaly) is
   *  absent, as is a node `resolvedNodes` lists only because an earlier
   *  event observed it. */
  readonly observedNodes: readonly NodeId[];
}

export const MERGE_STREAMS: readonly MergeStream[] = ["query", "session"];
