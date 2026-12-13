/**
 * Agent events and the frames and entries inside them, for tests
 * that feed the real fold (`nextAgentState`). Ids are numbered: an argument
 * `n` means the uuid `entryIdN(n)`, and an event the hub gives a node id
 * takes that id's number. SESSION_ID_A/B/C are session ids.
 */

import { newNodeId, type NodeId, type SessionId } from "../ids.ts";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState, nextAgentState } from "./next-agent-state.ts";
import type {
  AgentEvent,
  AgentState,
  TwinExpectation,
} from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import { entryIdN, nodeIdN, sessionIdN } from "../id-fixtures.ts";

export const SESSION_ID_A = sessionIdN(1);
export const SESSION_ID_B = sessionIdN(2);
export const SESSION_ID_C = sessionIdN(3);

/** An SDK message as far as the fold reads it: an assistant message gets
 *  the usage payload and the (wire-mandatory) parent_tool_use_id. Typed
 *  `SDKMessage`, not `SdkFrame`, because tests put it in an `sdkFrame`
 *  event and in a `sessionAppended` event, whose field is an `SDKMessage`. */
export function sdkMessage(
  type:
    | "assistant"
    | "result"
    | "system"
    | "stream_event"
    | "user"
    | "conversation_reset",
  fields: Record<string, unknown> = {},
): SDKMessage {
  return {
    type,
    session_id: SESSION_ID_A,
    ...(type === "assistant" && {
      parent_tool_use_id: null,
      message: { content: [], usage: { input_tokens: 5, output_tokens: 7 } },
    }),
    // Every result frame carries totals; `fields` can replace these.
    ...(type === "result" && { total_cost_usd: 0, modelUsage: {} }),
    ...fields,
  } as unknown as SDKMessage;
}

/** A frame event as the hub emits it: it carries `nodeId` (a new one
 *  unless given) iff the frame has no uuid. */
export function sdkFrameEvent(
  type: Parameters<typeof sdkMessage>[0],
  fields: Record<string, unknown> = {},
  nodeId: NodeId = newNodeId(),
): AgentEvent {
  const frame = sdkMessage(type, fields);
  return frame.uuid === undefined
    ? { kind: "sdkFrame", frame, nodeId }
    : { kind: "sdkFrame", frame };
}

export const assistantQuery = (
  n: number,
  sessionId: SessionId = SESSION_ID_A,
): AgentEvent =>
  sdkFrameEvent("assistant", { uuid: entryIdN(n), session_id: sessionId });

export const streamEvent = (n: number): AgentEvent =>
  sdkFrameEvent("stream_event", { uuid: entryIdN(n) });

export const boundaryMessage = (n: number): SDKMessage =>
  sdkMessage("system", {
    subtype: "compact_boundary",
    uuid: entryIdN(n),
    compact_metadata: { trigger: "manual", pre_tokens: 100 },
  });

export const entryEvent = (
  entry: SessionEntry,
  twinExpectation: TwinExpectation = "expected",
): AgentEvent => ({
  kind: "sessionEntry",
  entry,
  twinExpectation,
  leaf: { entryId: entry.uuid! },
  awaitingAnchors: [],
});

/** A uuid-less entry as the hub emits it: its node id is `entryIdN(nodeNumber)`. */
export const uuidlessEntryEvent = (
  nodeNumber: number,
  entry: SessionEntry = { type: "summary", summary: "s" } as SessionEntry,
): AgentEvent => ({
  kind: "sessionEntry",
  entry,
  nodeId: entryIdN(nodeNumber),
  twinExpectation: "none",
  leaf: null,
  awaitingAnchors: [],
});

// --- prompts: uuid `entryIdN(n)`, dequeued as the query observation,
// filed as a `user` entry (a merged run under its last uuid) or, steered, as
// a `queued_command` attachment naming the uuid as source_uuid. The queued
// event itself has node id `nodeIdN(n)`, a query node of its own.

/** Prompt `n` queued. The event is a node of its own, `nodeIdN(n)` unless
 *  given; every other field overrides the message's. */
export function queueEvent(
  n: number,
  {
    text = "hello",
    nodeId = nodeIdN(n),
    ...messageOverrides
  }: Partial<SDKUserMessage> & { text?: string; nodeId?: NodeId } = {},
): AgentEvent {
  return {
    kind: "userMessageQueued",
    nodeId,
    message: {
      type: "user",
      message: { role: "user", content: text },
      parent_tool_use_id: null,
      uuid: entryIdN(n),
      ...messageOverrides,
    },
  };
}
export const dequeueEvent = (
  delivery: "turn" | "steer" | "append",
  [first, ...rest]: [number, ...number[]],
): AgentEvent => ({
  kind: "userMessageDequeued",
  delivery,
  entryIds: [entryIdN(first), ...rest.map(entryIdN)],
});
export const promptEntryEvent = (n: number, parent?: number): AgentEvent =>
  entryEvent(
    {
      type: "user",
      uuid: entryIdN(n),
      parentUuid: parent === undefined ? null : entryIdN(parent),
      message: { role: "user", content: "hello" },
    },
    "none",
  );
export const steerEntry = (n: number, source: number): SessionEntry => ({
  type: "attachment",
  uuid: entryIdN(n),
  parentUuid: null,
  attachment: {
    type: "queued_command",
    prompt: "steer text",
    source_uuid: entryIdN(source),
  },
});
export const steerEntryEvent = (n: number, source: number): AgentEvent =>
  entryEvent(steerEntry(n, source), "none");
/** Node ids of the two events here that have no entry. They are
 *  `nodeIdN`s, so no entry id equals them; the numbers are high so that a
 *  test's own `nodeIdN(n)` stays clear of them. */
export const SCAN_COMPLETE_NODE_ID = nodeIdN(900);
export const INIT_NODE_ID = nodeIdN(901);

/** SESSION_ID_A's init: query-only, pends only behind earlier query ids. */
export const init = sdkFrameEvent(
  "system",
  { subtype: "init", uuid: undefined },
  INIT_NODE_ID,
);

export const queryChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "querySessionChanged",
  sessionId,
});
export const fileChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId,
});
/** A same-file rescan of `sessionId`, node id `entryIdN(nodeNumber)`. */
export const rescan = (
  sessionId: SessionId,
  nodeNumber: number,
): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId,
  nodeId: entryIdN(nodeNumber),
});
export const scanComplete: AgentEvent = {
  kind: "scanComplete",
  nodeId: SCAN_COMPLETE_NODE_ID,
};
/** A contextChanged for `boundary`, node id `entryIdN(nodeNumber)`. */
export const contextChanged = (
  boundary: number,
  nodeNumber: number,
): AgentEvent => ({
  kind: "contextChanged",
  nodeId: entryIdN(nodeNumber),
  boundary: entryIdN(boundary),
  leaf: { entryId: entryIdN(boundary) },
});

/** `seed` folded with `events`; `seed` itself for none. */
export const stateAfter = (
  seed: AgentState,
  events: readonly AgentEvent[],
): AgentState => events.reduce(nextAgentState, seed);

/** The hub's construction: SESSION_ID_A announced as the query session, its
 *  start node pending on `query`. */
export const announcedA: AgentState = nextAgentState(
  initialAgentState(),
  queryChanged(SESSION_ID_A),
);
/** The events of the follower opening SESSION_ID_A's file with nothing in it. */
export const fileOpenA = [fileChanged(SESSION_ID_A), scanComplete];
