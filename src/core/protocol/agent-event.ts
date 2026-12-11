import {
  asEntryId,
  sessionStartNodeId,
  type EntryId,
  type NodeId,
  type SessionId,
} from "../ids.ts";
import type {
  NonNullableUsage,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  queuedCommandSourceEntryId,
  submittedEntryId,
  type SessionEntry,
} from "../session/file.ts";
import type { TreeNodeRef } from "../tree/nodes.ts";
import type { SdkControlApplied } from "./messages.ts";
import type { PermissionRequest, PermissionResolution } from "./permission.ts";
import type { SdkFrame } from "./sdk-frame.ts";
import type { MergeStream } from "./session-state.ts";
import type { TrackerAnomaly } from "./tracker-anomaly.ts";

export type MessageDelivery = "turn" | "steer" | "append";

/** The classification table's prediction for an occurrence on one stream:
 *  does the other stream carry its twin? `possible` covers the classes the
 *  table cannot decide from the occurrence alone (docs/specs/
 *  session-tracker.md, "The classification table"); the merge waits for
 *  the twin as for `expected`, but a stream skipping it is no anomaly. */
export type TwinExpectation = "expected" | "possible" | "none";

/**
 * The augmented event stream: every frame, plus the events
 * only the daemon can know about, serialized so an observer can follow what is
 * happening. This is protocol: the daemon's event hub writes exactly this
 * stream to every subscriber and folds its own state over the same stream
 * (next-agent-state.ts) — so daemon state is always reconstructible by an observer.
 *
 * The CLI's queue operations are invisible on the live stream, so the daemon
 * models the queue (queue-model.ts) and synthesizes the queued/dequeued pair:
 * `userMessageQueued` at acceptance, `userMessageDequeued` next to the SDK
 * message that triggered the dequeue: a steer's dequeue immediately before
 * the assistant frame that absorbed it (the file's order), a turn's or
 * append's immediately after the `result` that dequeued it. A message's
 * uuid is stamped by the daemon before delivery — the uuid its
 * session-file entry carries — so out-of-order dequeuing (a `next` cutting
 * ahead of a `later`) is unambiguous and a dequeue names the entry it
 * predicts. A run — the querying prefix of the top-priority bucket, or a
 * lone append (docs/claude-agent-sdk.md, "Queued prompts coalesce by run")
 * — dequeues as one event carrying all its uuids: it runs as a single turn
 * with a single `result`, filed under the last uuid. A steer and an append
 * are always a run of one (queue-model.ts); consumers need not special-case
 * them.
 *
 * Every event is a node of its session's stream merge (`eventNodeId`), on
 * exactly one stream (`eventStream`): one whose payload carries no uuid is
 * stamped by the hub at emission — `nodeId` beside an unmutated payload —
 * and observed on its stream, excluded from the other, so it resolves
 * right behind its stream predecessors and a subscriber can place it in
 * file order. `shutdown` is such a node on every live session.
 */
export type AgentEvent =
  // `nodeId` is the event's own; `message.uuid` is the prompt's stamped uuid.
  | { kind: "userMessageQueued"; nodeId: NodeId; message: SDKUserMessage }
  | {
      kind: "userMessageDequeued";
      delivery: MessageDelivery;
      entryIds: readonly [EntryId, ...EntryId[]];
    }
  | { kind: "compactSent"; nodeId: NodeId; message: SDKUserMessage } // /compact issued while Idle
  | { kind: "interruptSent"; nodeId: NodeId }
  | { kind: "controlApplied"; nodeId: NodeId; request: SdkControlApplied }
  // Emitted after the sessionEntry that completes a compact_boundary — the
  // boundary's own, or its anchor's when the block was deferred — whatever
  // wrote it (native compaction or set-context). `leaf` is the final
  // post-boundary context tip (null after a wipe).
  | {
      kind: "contextChanged";
      nodeId: NodeId;
      boundary: EntryId;
      leaf: TreeNodeRef | null;
    }
  // `nodeId` only when the frame carries none (stream events, results,
  // system frames).
  | { kind: "sdkFrame"; frame: SdkFrame; nodeId?: NodeId }
  // A query-stream item outside `SdkFrame` (`knownSdkFrame` rejected it),
  // passed on unread so that `sdkFrame` and this kind together are
  // everything the Query yielded. It is a kind of its own, and never a
  // catch-all member of `SdkFrame`, because code switches on a frame's
  // `type` with no fallback: a frame the type does not list falls out of
  // such a switch as `undefined` and crashes its caller (the TUI crashed
  // this way on `command_lifecycle`), and a `type: string` member would
  // stop the compiler flagging the missing case. `nodeId` is the frame's
  // uuid when it has one. A `trackerAnomaly` (`unknown-frame`) follows.
  | { kind: "unknownSdkFrame"; nodeId: NodeId; frame: unknown }
  // One per canonical log entry of the tracked file, in file order, emitted
  // as soon as the follower reads the line (never held for resolution:
  // subscribers run the same merge). `entry` is the complete entry for every
  // class; `nodeId` only when the entry carries none. `twinExpectation` is the
  // tracker's class decision (`none` = session-only; a prediction from the
  // table, not an observation): the fold reads it rather than
  // re-classifying, so daemon and subscribers cannot disagree. `leaf` is
  // the context tree's leaf after this entry and `lastAssistant` the
  // usage/model of the last non-excluded, non-sidechain assistant on
  // contextAt(leaf) (absent when none; each field independently optional)
  // — daemon-computed, so clients fold them without owning a tree.
  // `awaitingAnchors` lists the boundaries whose blocks are still deferred
  // (session tracker incomplete).
  | {
      kind: "sessionEntry";
      entry: SessionEntry;
      nodeId?: NodeId;
      twinExpectation: TwinExpectation;
      leaf: TreeNodeRef | null;
      lastAssistant?: { usage?: NonNullableUsage; model?: string };
      awaitingAnchors: readonly EntryId[];
    }
  // The head of a session's query chain, node `sessionId`: emitted before
  // the first frame carrying it (for the daemon's seeded id, at hub
  // construction). It resolves with the `sessionFileChanged` that starts
  // the same session on the file side, so the session's frames
  // stay pending until its file is followed.
  | { kind: "querySessionChanged"; sessionId: SessionId }
  // The follower moved to `sessionId`: the old file's SessionState is dropped
  // and the new file is about to be scanned.
  | {
      kind: "sessionFileChanged";
      sessionId: SessionId;
      /** Absent for a session start: its node is `sessionId`, the same
       *  node `querySessionChanged` observes on `query`, so the session's
       *  two chains meet at their heads. A same-file rescan re-announces a
       *  session whose id already heads its `session` chain, and an id may
       *  appear only once per stream, so it carries a fresh node of its own,
       *  excluded from `query`. */
      nodeId?: NodeId;
    }
  // The follower's start() has returned for the tracked file: every entry
  // the file held when it was opened has been folded.
  | { kind: "scanComplete"; nodeId: NodeId }
  // The daemon appended an entry to the query file itself (set-context):
  // its query-stream form, one event per entry in file order, emitted
  // before the drain that delivers the entries — the echo the CLI would
  // have produced had it written them.
  | { kind: "sessionAppended"; message: SDKMessage }
  // An anomaly the daemon detected — by its fold (merge errors,
  // head-mismatch: reported right after the event whose fold raised it)
  // or by its tracker (follower failure, malformed line, classification at
  // the dedup site, awaiting-anchor) — with the diagnostic bundle it wrote.
  // Clients react to this event; the fold only observes its node.
  | {
      kind: "trackerAnomaly";
      nodeId: NodeId;
      stream: MergeStream;
      anomaly: TrackerAnomaly;
      bundlePath: string;
    }
  // A permission ask and its answer: daemon bookkeeping on `query`, where
  // the ask sits at a definite point among the SDK frames (after the
  // tool_use that raised it, before its tool_result). Hub-stamped, and
  // excluded from the session stream unconditionally: the session file
  // never records an ask. `permissionResolved` is transient — a
  // subscriber attaching later sees only the ask's absence from the
  // snapshot — so it repeats the ask's `toolName`: a subscriber that
  // never saw the ask can still tell what was answered.
  | { kind: "permissionRequested"; nodeId: NodeId; request: PermissionRequest }
  | {
      kind: "permissionResolved";
      nodeId: NodeId;
      toolUseId: string;
      toolName: string;
      resolution: PermissionResolution;
    }
  // Emitted by the daemon before any teardown, so subscribers can distinguish
  // a deliberate shutdown (archive → SIGTERM, stream end) from a crash (socket
  // close with no announcement). Delivery is best-effort: process exit races
  // kernel buffers, so a lost line degrades to an unannounced close.
  | { kind: "shutdown"; nodeId: NodeId; reason: string };

/** The report of one anomaly the daemon detected. */
export type TrackerAnomalyEvent = Extract<
  AgentEvent,
  { kind: "trackerAnomaly" }
>;

/** An event as its emitter hands it to the hub: without the `nodeId` the hub
 *  stamps (optional payload-side uuids are the emitter's to set). */
export type Unstamped<E> = E extends { nodeId: NodeId }
  ? Omit<E, "nodeId" | "bundlePath">
  : E;

/** The node that holds `entry` as its content. An entry that records a
 *  prompt under a uuid of its own is content of that prompt's node: a
 *  `queued_command` attachment (the prompt it steered) and a refused slash
 *  command's line (`submittedEntryId`). Any other entry is content of its
 *  own node. Undefined
 *  for an entry without a uuid: its node is the uuid stamped on its
 *  `sessionEntry` event. */
export function entryOwnerNode(entry: SessionEntry): EntryId | undefined {
  return (
    queuedCommandSourceEntryId(entry) ?? submittedEntryId(entry) ?? entry.uuid
  );
}

/** The event's merge nodes in stream order, its identity last — the
 *  payload's uuid when it carries one (a frame's, an entry's, a
 *  dequeue's run key, a session start's session id), else the stamped
 *  `nodeId`. An entry whose owner node is not its own
 *  (`entryOwnerNode`) first observes that prompt's node (the dequeue's
 *  `query` node it meets), so the entry's own node, a `session`-only one,
 *  resolves only behind the prompt it records: never before its dequeue,
 *  when the stream has one (a scan of a session file has none). */
export function eventNodes(event: AgentEvent): readonly [NodeId, ...NodeId[]] {
  switch (event.kind) {
    case "userMessageDequeued":
      return [event.entryIds[event.entryIds.length - 1]!];
    case "sdkFrame":
      return [
        event.frame.uuid !== undefined
          ? asEntryId(event.frame.uuid)
          : event.nodeId!,
      ];
    case "sessionEntry": {
      const ownerNode = entryOwnerNode(event.entry);
      return ownerNode === event.entry.uuid
        ? [ownerNode ?? event.nodeId!]
        : [ownerNode!, event.entry.uuid!];
    }
    case "sessionAppended":
      return [asEntryId(event.message.uuid!)];
    case "querySessionChanged":
      return [sessionStartNodeId(event.sessionId)];
    case "sessionFileChanged":
      return [event.nodeId ?? sessionStartNodeId(event.sessionId)];
    case "userMessageQueued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "contextChanged":
    case "scanComplete":
    case "unknownSdkFrame":
    case "trackerAnomaly":
    case "permissionRequested":
    case "permissionResolved":
    case "shutdown":
      return [event.nodeId];
  }
}

/** The merge node the event is content of: the first of
 *  `eventNodes(event)`. It differs from `eventNodeId` only for an entry
 *  that records a prompt under a uuid of its own (`entryOwnerNode`): under
 *  the prompt's uuid it twins with that prompt's dequeue. The entry's own
 *  node orders it and resolves with no content. */
export function eventOwnerNode(event: AgentEvent): NodeId {
  return eventNodes(event)[0];
}

/** The event's identity: the last of `eventNodes(event)`. */
export function eventNodeId(event: AgentEvent): NodeId {
  return eventNodes(event).at(-1)!;
}
