import { sessionIdKeys, type SessionId } from "../../ids.ts";
import {
  type AgentEvent,
  eventNodes,
  eventNodeId,
  type AgentState,
  type TrackerAnomaly,
} from "../../protocol/index.ts";
import {
  eventClass,
  eventStream,
  twinOnOther,
} from "../stream-classification.ts";
import { withSession } from "../with-session.ts";
import { withAnomalies } from "../tracker-anomaly.ts";
import { observeOn } from "./observe-on.ts";

/** The sessions the event is observed on: both start events their own
 *  `sessionId`, `shutdown` every session, otherwise the session of
 *  `eventStream(event)` (`querySessionId` / `fileSessionId`) — empty
 *  while that is undefined. */
export function observedSessions(
  state: AgentState,
  event: AgentEvent,
): readonly SessionId[] {
  switch (event.kind) {
    case "querySessionChanged":
    case "sessionFileChanged":
      return [event.sessionId];
    case "shutdown":
      return sessionIdKeys(state.sessions);
    case "userMessageQueued":
    case "userMessageDequeued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "contextChanged":
    case "sdkFrame":
    case "sessionEntry":
    case "scanComplete":
    case "sessionAppended":
    case "permissionRequested":
    case "permissionResolved":
    case "unknownSdkFrame":
    case "trackerAnomaly": {
      const sessionId =
        eventStream(event) === "query"
          ? state.querySessionId
          : state.fileSessionId;
      return sessionId === undefined ? [] : [sessionId];
    }
  }
}

/** The one merge call site for events: every node of `eventNodes(event)`
 *  observed on `eventStream(event)` in every `observedSessions` session,
 *  a first observation classified for the other stream per
 *  `twinOnOther`; each node the merge took is published in that
 *  session's `observedNodes`. Anomalies (`merge-error`, no observation): no
 *  session for the stream; a session id in `observedSessions` without a
 *  `SessionState`; an `sdkFrame` whose `session_id` is not
 *  `querySessionId`. */
export function observeEvent(state: AgentState, event: AgentEvent): AgentState {
  const stream = eventStream(event);
  const nodes = eventNodes(event);
  const className = eventClass(event);
  const sessionIds = observedSessions(state, event);
  const anomaly = (detail: string): AgentState =>
    withAnomalies(state, [
      {
        kind: "merge-error",
        detail: `${className} ${eventNodeId(event)} on ${stream}: ${detail}`,
      },
    ]);
  if (
    event.kind === "sdkFrame" &&
    event.frame.session_id !== state.querySessionId
  ) {
    return anomaly(`session ${event.frame.session_id} not announced`);
  }
  if (sessionIds.length === 0 && event.kind !== "shutdown") {
    return anomaly("no session");
  }
  let nextState = state;
  const anomalies: TrackerAnomaly[] = [];
  for (const sessionId of sessionIds) {
    let session = nextState.sessions[sessionId];
    if (session === undefined) {
      anomalies.push({
        kind: "merge-error",
        detail: `${className} ${eventNodeId(event)} on ${stream}: session ${sessionId} has no state`,
      });
      continue;
    }
    for (const nodeId of nodes) {
      // The table answers for a first observation only. An existing node
      // with a `none` answer is normal, not an anomaly: a prompt entry or
      // a steer's `source_uuid` after its dequeue is already on `query`,
      // and the merge does not record that it got there by a dequeue.
      const twinExpectation = Object.hasOwn(session.merge.nodes, nodeId)
        ? "expected"
        : twinOnOther(event, nodeId, state, session);
      const observation = observeOn(
        session,
        stream,
        nodeId,
        className,
        twinExpectation,
      );
      session = observation.mergeRejected
        ? observation.session
        : {
            ...observation.session,
            observedNodes: [...observation.session.observedNodes, nodeId],
          };
      anomalies.push(...observation.anomalies);
    }
    nextState = withSession(nextState, sessionId, session);
  }
  return withAnomalies(nextState, anomalies);
}
