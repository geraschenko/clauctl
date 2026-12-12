import type { AgentEvent, AgentState } from "../protocol/index.ts";
import { entryCacheExpiryEstimateMs } from "../session/cache-expiry.ts";
import { costStateSessionTotals } from "../session/cost-state.ts";
import { sessionSettled } from "./selectors.ts";
import { withSession } from "./with-session.ts";

/** Before the observation: an entry whose uuid the query stream already
 *  reported ends the tracked file's scan exclusion (`twinOnOther`
 *  reads it). */
export function withScanExclusionEnded(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sessionEntry" }>,
): AgentState {
  const sessionId = state.fileSessionId;
  const entryId = event.entry.uuid;
  if (sessionId === undefined || entryId === undefined) return state;
  const trackedSession = state.sessions[sessionId];
  return trackedSession === undefined ||
    !trackedSession.scanExcluded ||
    !Object.hasOwn(trackedSession.merge.nodes, entryId)
    ? state
    : withSession(state, sessionId, { ...trackedSession, scanExcluded: false });
}

/** The tracked session after one of its file's entries, which
 *  `observeEvent` has already made a node of the merge. Each kind of
 *  evidence has its own rule:
 *  - The leaf and the awaiting anchors are always taken.
 *  - Usage, model and CLI version are taken only when the session is
 *    settled. Until then the query stream is ahead of the file.
 *  - Saved session totals are taken when the session is settled, or
 *    when they are higher than the known ones.
 *  - The entry's cache expiry estimate, when it has one, is always
 *    taken. */
export function foldSessionEntry(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sessionEntry" }>,
): AgentState {
  const sessionId = state.fileSessionId;
  if (sessionId === undefined) return state;
  const trackedSession = state.sessions[sessionId];
  if (trackedSession === undefined) return state;
  let session = {
    ...trackedSession,
    treeLeaf: event.leaf,
    awaitingAnchors: event.awaitingAnchors,
  };
  let nextState = state;
  if (sessionSettled(session, sessionId)) {
    const {
      lastUsage: _lastUsage,
      model: _model,
      ...sessionWithoutUsageAndModel
    } = session;
    const usage = event.lastAssistant?.usage;
    const model = event.lastAssistant?.model;
    session = {
      ...sessionWithoutUsageAndModel,
      ...(usage !== undefined && { lastUsage: usage }),
      ...(model !== undefined && { model }),
    };
    if (typeof event.entry.version === "string") {
      nextState = { ...nextState, claudeCodeVersion: event.entry.version };
    }
  }
  // Only a `cost-state` entry says anything about the totals, so the
  // known ones stay through every other entry. On a settled file the
  // entry is the newest report: a result after it in the merge order
  // would pend behind a frame whose entry the file still owes. On an
  // unsettled file such a result may already be folded, so the entry
  // counts only when its total is higher. A session's total only grows
  // along the merge order, so a higher one is newer
  // (docs/specs/session-totals.md, "Edge cases").
  const costStateTotals = costStateSessionTotals(event.entry);
  if (
    costStateTotals !== undefined &&
    (sessionSettled(session, sessionId) ||
      session.sessionTotals === undefined ||
      costStateTotals.totalCostUsd > session.sessionTotals.totalCostUsd)
  ) {
    session = { ...session, sessionTotals: costStateTotals };
  }
  // The cache expiry estimate is taken even from an unsettled file. No
  // frame carries one, so the query stream cannot be ahead of the file.
  const cacheExpiryEstimateMs = entryCacheExpiryEstimateMs(event.entry);
  if (cacheExpiryEstimateMs !== undefined) {
    session = { ...session, cacheExpiryEstimateMs };
  }
  return withSession(nextState, sessionId, session);
}
