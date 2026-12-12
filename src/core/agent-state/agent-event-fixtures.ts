/**
 * Agent events and the frames and entries inside them, for tests
 * that feed the real fold (`nextAgentState`). Ids are numbered: an argument
 * `n` means the uuid `entryIdN(n)`, and an event the hub would stamp takes its
 * stamp's number. SESSION_A/B/C are session ids.
 */

import type { SessionId } from "../ids.ts";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState, nextAgentState } from "./next-agent-state.ts";
import type {
  AgentEvent,
  AgentState,
  TwinExpectation,
} from "../protocol/index.ts";
import type { SessionEntry } from "../session/file.ts";
import { entryIdN, stampN, testSessionId } from "../id-fixtures.ts";

export const SESSION_A = testSessionId("aaaaaaaa-0000-0000-0000-000000000001");
export const SESSION_B = testSessionId("bbbbbbbb-0000-0000-0000-000000000002");
export const SESSION_C = testSessionId("cccccccc-0000-0000-0000-000000000003");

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
    session_id: SESSION_A,
    ...(type === "assistant" && {
      parent_tool_use_id: null,
      message: { content: [], usage: { input_tokens: 5, output_tokens: 7 } },
    }),
    // Every result frame carries totals; `fields` can replace these.
    ...(type === "result" && { total_cost_usd: 0, modelUsage: {} }),
    ...fields,
  } as unknown as SDKMessage;
}

/** A frame event as the hub emits it: stamped `entryIdN(eventStamp)`
 *  iff the frame carries no uuid. */
export function sdkFrameEvent(
  type: Parameters<typeof sdkMessage>[0],
  fields: Record<string, unknown> = {},
  eventStamp?: number,
): AgentEvent {
  const frame = sdkMessage(type, fields);
  return frame.uuid === undefined
    ? { kind: "sdkFrame", frame, nodeId: entryIdN(eventStamp!) }
    : { kind: "sdkFrame", frame };
}

export const assistantQuery = (
  n: number,
  sessionId: SessionId = SESSION_A,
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

/** A uuid-less entry as the hub emits it: stamped `entryIdN(eventStamp)`. */
export const uuidlessEntryEvent = (
  eventStamp: number,
  entry: SessionEntry = { type: "summary", summary: "s" } as SessionEntry,
): AgentEvent => ({
  kind: "sessionEntry",
  entry,
  nodeId: entryIdN(eventStamp),
  twinExpectation: "none",
  leaf: null,
  awaitingAnchors: [],
});

// --- prompts: stamped uuid `entryIdN(n)`, dequeued as the query observation,
// filed as a `user` entry (a merged run under its last uuid) or, steered, as
// a `queued_command` attachment naming the uuid as source_uuid. The queued
// event itself is stamped `stampN(n)`, a query node of its own.

export const queued = (n: number, text: string): AgentEvent => ({
  kind: "userMessageQueued",
  nodeId: stampN(n),
  message: {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
    uuid: entryIdN(n),
  },
});
export const dequeued = (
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
/** SESSION_A's init: query-only, stamped entryIdN(901), pends only behind
 *  earlier query ids. */
export const init = sdkFrameEvent(
  "system",
  { subtype: "init", uuid: undefined },
  901,
);

export const queryChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "querySessionChanged",
  sessionId,
});
export const fileChanged = (sessionId: SessionId): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId,
});
/** A same-file rescan of `sessionId`, stamped `entryIdN(stamp)`. */
export const rescan = (sessionId: SessionId, stamp: number): AgentEvent => ({
  kind: "sessionFileChanged",
  sessionId,
  nodeId: entryIdN(stamp),
});
export const scanComplete: AgentEvent = {
  kind: "scanComplete",
  nodeId: entryIdN(900),
};
/** A contextChanged for `boundary`, stamped `entryIdN(stamp)`. */
export const contextChanged = (
  boundary: number,
  stamp: number,
): AgentEvent => ({
  kind: "contextChanged",
  nodeId: entryIdN(stamp),
  boundary: entryIdN(boundary),
  leaf: { entryId: entryIdN(boundary) },
});

/** `seed` folded with `events`; `seed` itself for none. */
export const stateAfter = (
  seed: AgentState,
  events: readonly AgentEvent[],
): AgentState => events.reduce(nextAgentState, seed);

/** The hub's construction: SESSION_A announced as the query session, its
 *  start node pending on `query`. */
export const announcedA: AgentState = nextAgentState(
  initialAgentState(),
  queryChanged(SESSION_A),
);
/** The events of the follower opening SESSION_A's file with nothing in it. */
export const fileOpenA = [fileChanged(SESSION_A), scanComplete];
