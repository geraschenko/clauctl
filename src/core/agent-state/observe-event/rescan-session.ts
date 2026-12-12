import type { NodeId } from "../../ids.ts";
import { pendingIds } from "../../stream-merge.ts";
import { freshSessionState } from "../session-state.ts";
import type {
  SessionState,
  TrackerAnomaly,
  TwinExpectation,
} from "../../protocol/index.ts";
import { type Observation, observeOn } from "./observe-on.ts";

/** The tracked file's session rebuilt for a same-file rescan: fresh
 *  merge, the old session's pending query ids re-observed on `query`
 *  with their `session` twin expectations, `pendingLeaf` and the usage,
 *  model, totals and cache expiry evidence kept; everything else the
 *  log told us forgotten. */
export function rescanSession(trackedSession: SessionState): Observation {
  let session: SessionState = {
    ...freshSessionState(),
    pendingLeaf: trackedSession.pendingLeaf,
    ...(trackedSession.lastUsage !== undefined && {
      lastUsage: trackedSession.lastUsage,
    }),
    ...(trackedSession.model !== undefined && { model: trackedSession.model }),
    ...(trackedSession.sessionTotals !== undefined && {
      sessionTotals: trackedSession.sessionTotals,
    }),
    ...(trackedSession.cacheExpiryEstimateMs !== undefined && {
      cacheExpiryEstimateMs: trackedSession.cacheExpiryEstimateMs,
    }),
  };
  const anomalies: TrackerAnomaly[] = [];
  for (const nodeId of pendingIds(trackedSession.merge, "query")) {
    const observation = observeOn(
      session,
      "query",
      nodeId,
      "rescan",
      sessionTwinExpectation(trackedSession, nodeId),
    );
    session = observation.session;
    anomalies.push(...observation.anomalies);
  }
  return { session, anomalies };
}

/** What `session`'s merge recorded about `nodeId`'s session twin. */
function sessionTwinExpectation(
  session: SessionState,
  nodeId: NodeId,
): TwinExpectation {
  if (session.merge.nodes[nodeId]!.excludedFrom.includes("session")) {
    return "none";
  }
  if (session.skipTolerated.includes(nodeId)) return "possible";
  return "expected";
}
