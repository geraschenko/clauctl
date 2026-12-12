/**
 * The protocol directory's only import surface (eslint
 * `no-restricted-imports`); the siblings are implementation and import each
 * other directly, never this file.
 */

export {
  type AgentEvent,
  entryOwnerNode,
  eventNodes,
  eventOwnerNode,
  eventNodeId,
  type MessageDelivery,
  type TrackerAnomalyEvent,
  type TwinExpectation,
  type Unstamped,
} from "./agent-event.ts";
export {
  type CommandLifecycleFrame,
  isUnpinnedSystemFrame,
  knownSdkFrame,
  unknownFrameClass,
  type SdkFrame,
  /** @public */ type UndeclaredSdkFrame,
} from "./sdk-frame.ts";
export { MODEL_FACTS_FIELDS, type ModelFacts } from "./model-facts.ts";
export type { ResultSessionTotals, SessionTotals } from "./session-totals.ts";
export type {
  /** @public */ CostStateSessionTotals,
  ModelTotals,
} from "../session/cost-state.ts";
export {
  /** @public */ type AgentActivity,
  type AgentState,
  type TaskState,
} from "./agent-state.ts";
export {
  allowFeedbackContext,
  allowFeedbackOf,
  hookContextDisplayText,
  NOT_PENDING_ERROR,
  PLAIN_DENY_MESSAGE,
  REJECTION_PREFIX,
  type PermissionRequest,
  type PermissionResolution,
} from "./permission.ts";
export {
  ENTRY_PAYLOADS,
  type EntryPayload,
  type FlagSettings,
  type GetContextResponse,
  /** @public */ type GetEntriesByIdsRequest,
  type GetEntriesResponse,
  /** @public */ type GetEntriesSnapshotRequest,
  isControlMutation,
  isControlRead,
  isGetEntriesByIds,
  parseSetContextRequest,
  type ProtocolRequest,
  type ProtocolRequestRecord,
  type ProtocolResponse,
  type SdkControlApplied,
  type SdkControlMutation,
  type SdkControlRead,
  type SetContextRequest,
  type SetContextResponse,
  type SubscribeAttachment,
  type SubscribeResponse,
  type SubscribeWithHistoryResponse,
  /** @public */ type TurnPriority,
} from "./messages.ts";
export { onEachLine } from "./lines.ts";
export {
  MERGE_STREAMS,
  type MergeStream,
  type SessionState,
} from "./session-state.ts";
// The wire carries session entries (the `sessionEntry` event, the entry
// responses), so a client names the type without importing core/session.
export type { SessionEntry } from "../session/file.ts";
export type { TrackerAnomaly } from "./tracker-anomaly.ts";
export { PROTOCOL_NAME, PROTOCOL_VERSION } from "./version.ts";
