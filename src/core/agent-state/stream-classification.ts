/**
 * Classifies each event for the merge of the query and session streams:
 * which stream it is a node of (`eventStream`), whether the other stream
 * carries its twin (the classification table of docs/stream-merging.md:
 * `expectsSessionTwin`, `expectsSdkTwin`, `twinOnOther`), and its label
 * in anomaly details (`classOf`, `eventClass`).
 */

import type { NodeId } from "../ids.ts";
import { entryOwnerNode } from "../protocol/index.ts";
import type {
  AgentEvent,
  MergeStream,
  AgentState,
  SessionState,
  TwinExpectation,
  SdkFrame,
} from "../protocol/index.ts";
import { submittedEntryId, type SessionEntry } from "../session/file.ts";
import {
  isToolResultEntry,
  syntheticAssistantKind,
} from "../session/entry-predicates.ts";

/** `type/subtype` of a frame or log entry, for anomaly details
 *  and event annotations. */
export function classOf(item: { type?: string; subtype?: string }): string {
  return item.subtype === undefined
    ? (item.type ?? "?")
    : `${item.type}/${item.subtype}`;
}

/** The twin of a `system` frame or entry whose subtype is the same on
 *  both streams. `informational` is `possible`: a prompt a hook blocks
 *  gives a frame and an entry with one uuid, a hook's `systemMessage` a
 *  frame alone, and nothing on the occurrence tells them apart
 *  (tests/sdk/notice-sources.test.ts). Refusals are `expected` on belief:
 *  real session files hold the entries and the SDK declares the frames,
 *  but no test provokes a refusal; a head-mismatch anomaly is what would
 *  disprove it. `model_fallback` is `possible`: a fallback during a turn
 *  gives a frame and an entry with one uuid
 *  (tests/sdk/undeclared-system-frames.test.ts); by the CLI's code a
 *  fallback at startup gives a frame alone
 *  (docs/derisk/undeclared-system-frames/FINDINGS.md). */
function systemTwinExpectation(subtype: string | undefined): TwinExpectation {
  switch (subtype) {
    case "compact_boundary":
    case "model_refusal_fallback":
    case "model_refusal_no_fallback":
      return "expected";
    case "informational":
    case "model_fallback":
      return "possible";
    case undefined:
    default:
      return "none";
  }
}

/** The classification table, one function per side: whether the other
 *  stream carries this occurrence's twin. An occurrence with no twin
 *  (`none`) is still a node of the stream merge: it resolves only after
 *  every node before it on its own stream has (docs/stream-merging.md). `expectsSdkTwin` needs the
 *  complete entry (it reads `message.content`), so the tracker calls it
 *  once per entry and publishes the answer as the event's
 *  `twinExpectation`; the fold reads that. */
export function expectsSessionTwin(frame: SdkFrame): TwinExpectation {
  if (frame.uuid === undefined || isSubagentTraffic(frame)) return "none";
  switch (frame.type) {
    case "assistant":
    case "user":
      return "expected";
    case "system":
      return systemTwinExpectation(frame.subtype);
    case "result":
    case "stream_event":
    case "tool_progress":
    case "auth_status":
    case "tool_use_summary":
    case "rate_limit_event":
    case "prompt_suggestion":
    case "conversation_reset":
    case "command_lifecycle":
      return "none";
  }
}

export function expectsSdkTwin(entry: SessionEntry): TwinExpectation {
  switch (entry.type) {
    case "assistant":
      // The resume turn closer is persisted but never emitted to the SDK
      // consumer; an API error travels both streams (classification
      // table; tests/sdk/synthetic-assistant.test.ts).
      return syntheticAssistantKind(entry) === "resumeTurnCloser"
        ? "none"
        : "expected";
    case "user":
      // A resumed CLI heals an unanswered call with an "interrupted"
      // result its query stream never carries, and live writers of the
      // same shape exist, so no field tells whether a twin will come
      // (sdk test "resume synthetics: …").
      if (entry.toolDenialKind === "interrupted") return "possible";
      return isToolResultEntry(entry) ||
        entry.isCompactSummary === true ||
        isLocalCommandStdout(entry)
        ? "expected"
        : "none";
    case "system":
      // The query stream carries a `local_command` as an `assistant`,
      // except a refused command's line, which no frame carries
      // (tests/sdk/refused-slash-command.test.ts).
      if (entry.subtype === "local_command") {
        return submittedEntryId(entry) === undefined ? "expected" : "none";
      }
      return systemTwinExpectation(entry.subtype);
    case undefined:
    default:
      return "none";
  }
}

/** Subagent traffic (user, assistant and their stream_events): its usage
 *  describes the subagent's own context, not this agent's, and its
 *  transcript lives in the subagent's own file, so none of its ids can
 *  meet an entry here — a subagent's merge is a separate one
 *  over that file (docs/follow-ups/subagent-activity.md). */
export function isSubagentTraffic(frame: SdkFrame): boolean {
  return (
    "parent_tool_use_id" in frame &&
    typeof frame.parent_tool_use_id === "string"
  );
}

/** The classification table's answer for a FIRST observation of `node`
 *  of `event` on `eventStream(event)`: does the other stream carry its
 *  twin? (`observeEvent` asks only when the node does not exist yet.) A
 *  stamped event is its stream's alone; a prompt still in
 *  `queuedMessages` is always `expected` — its `query` observation is its
 *  dequeue still to come. */
export function twinOnOther(
  event: AgentEvent,
  nodeId: NodeId,
  state: AgentState,
  session: SessionState,
): TwinExpectation {
  switch (event.kind) {
    case "userMessageQueued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "scanComplete":
    case "contextChanged":
    case "trackerAnomaly":
    case "permissionRequested":
    case "permissionResolved":
    case "shutdown":
      return "none";
    // Nothing says whether the file records a frame we do not know.
    case "unknownSdkFrame":
      return "possible";
    case "userMessageDequeued":
    case "querySessionChanged":
    case "sessionAppended":
      return "expected";
    case "sessionFileChanged":
      return event.nodeId === undefined ? "expected" : "none";
    case "sdkFrame":
      return expectsSessionTwin(event.frame);
    case "sessionEntry": {
      const awaitsDequeue = state.queuedMessages.some(
        (queued) => queued.entryId === nodeId,
      );
      // The prompt's node, named by an entry stored under another uuid.
      if (
        nodeId !== event.entry.uuid &&
        nodeId === entryOwnerNode(event.entry)
      ) {
        return awaitsDequeue ? "expected" : "none";
      }
      if (event.entry.uuid === undefined) return "none";
      if (awaitsDequeue) return "expected";
      return session.scanExcluded ? "none" : event.twinExpectation;
    }
  }
}

/** A slash command's output logged as a `user` entry, which the query
 *  stream replays (`isReplay`) — the shared `user` class that has no
 *  `tool_result` block (classification table). */
function isLocalCommandStdout(entry: SessionEntry): boolean {
  const content = (entry.message as { content?: unknown } | undefined)?.content;
  return (
    typeof content === "string" && content.startsWith("<local-command-stdout>")
  );
}

/** For anomaly details: `classOf` of the frame or entry the event
 *  carries, `"prompt"` for a dequeue, the kind otherwise. */
export function eventClass(event: AgentEvent): string {
  switch (event.kind) {
    case "userMessageDequeued":
      return "prompt";
    case "sdkFrame":
      return classOf(event.frame);
    case "sessionAppended":
      return classOf(event.message);
    case "sessionEntry":
      return classOf(event.entry);
    case "userMessageQueued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "contextChanged":
    case "querySessionChanged":
    case "sessionFileChanged":
    case "scanComplete":
    case "unknownSdkFrame":
    case "trackerAnomaly":
    case "permissionRequested":
    case "permissionResolved":
    case "shutdown":
      return event.kind;
  }
}

/** The one stream the event is a node of — what its position is
 *  synchronized with, not where it originated: `session` when the
 *  event's place is fixed relative to the file's append order, `query`
 *  when it is fixed relative to the frame sequence
 *  (docs/protocol.md, "The event stream"). */
export function eventStream(event: AgentEvent): MergeStream {
  switch (event.kind) {
    case "sessionEntry":
    case "sessionFileChanged":
    case "scanComplete":
    case "contextChanged":
      return "session";
    case "trackerAnomaly":
      return event.stream;
    case "sdkFrame":
    case "unknownSdkFrame":
    case "userMessageQueued":
    case "userMessageDequeued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "querySessionChanged":
    case "sessionAppended":
    case "permissionRequested":
    case "permissionResolved":
    case "shutdown":
      return "query";
  }
}
