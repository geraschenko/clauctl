/**
 * What the fold takes from a frame besides merging it: the evidence a
 * top-level frame gives about its session (the next leaf, the model, the
 * context size, the session totals) and about the models it names.
 */

import { asEntryId, asSessionId, type EntryId } from "../ids.ts";
import type {
  NonNullableUsage,
  SDKResultMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentEvent,
  type AgentState,
  type ModelFacts,
  type ModelTotals,
  type ResultSessionTotals,
  type SessionState,
  type SdkFrame,
} from "../protocol/index.ts";
import { isSubagentTraffic } from "./stream-classification.ts";
import { withSession } from "./with-session.ts";
import { toNonNullableUsage } from "../to-non-nullable-usage.ts";

/** The entry id of a leaf-eligible frame: the file entry it
 *  becomes is a tree row (user/assistant with a uuid). */
function leafEntryId(frame: SdkFrame): EntryId | undefined {
  return frame.type === "user" || frame.type === "assistant"
    ? asEntryId(frame.uuid)
    : undefined;
}

/** The session a frame's evidence belongs to: its `session_id`
 *  when that is the announced query session. Undefined otherwise — the
 *  frame's observation (`observeEvent`) reports it as not announced,
 *  and nothing else about the state changes. */
function announcedSession(
  state: AgentState,
  frame: SdkFrame,
): SessionState | undefined {
  const sessionId = asSessionId(frame.session_id!);
  return sessionId === state.querySessionId
    ? state.sessions[sessionId]
    : undefined;
}

/** Before the observation: a leaf-eligible top-level frame is its
 *  session's next leaf (the observation itself may resolve that node and
 *  clear `pendingLeaf` again). */
export function withPendingLeaf(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sdkFrame" }>,
): AgentState {
  const frame = event.frame;
  const session = announcedSession(state, frame);
  if (session === undefined || isSubagentTraffic(frame)) return state;
  const pendingLeaf = leafEntryId(frame);
  if (pendingLeaf === undefined) return state;
  return withSession(state, asSessionId(frame.session_id!), {
    ...session,
    pendingLeaf,
  });
}

/** A result frame's running totals and what it says about each model it
 *  names. Every per-model field is one or the other
 *  (tests/sdk/session-totals.test.ts). */
function resultReport(frame: SDKResultMessage): {
  readonly sessionTotals: ResultSessionTotals;
  readonly modelFacts: Readonly<Record<string, ModelFacts>>;
} {
  const modelTotals: Record<string, ModelTotals> = {};
  const modelFacts: Record<string, ModelFacts> = {};
  for (const [modelId, usage] of Object.entries(frame.modelUsage)) {
    const {
      contextWindow,
      maxOutputTokens,
      canonicalModel,
      provider,
      costBasis,
      ...totals
    } = usage;
    modelTotals[modelId] = totals;
    modelFacts[modelId] = {
      contextWindow,
      maxOutputTokens,
      ...(canonicalModel !== undefined && { canonicalModel }),
      ...(provider !== undefined && { provider }),
      ...(costBasis !== undefined && { costBasis }),
    };
  }
  return {
    sessionTotals: {
      source: "result",
      totalCostUsd: frame.total_cost_usd,
      modelTotals,
    },
    modelFacts,
  };
}

/** After the observation: per-session evidence from top-level frames
 *  (usage, model, totals), and the model facts a result frame carries. */
export function withFrameEvidence(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sdkFrame" }>,
): AgentState {
  const frame = event.frame;
  const session = announcedSession(state, frame);
  if (session === undefined || isSubagentTraffic(frame)) return state;
  if (frame.type === "assistant") {
    return withSession(state, asSessionId(frame.session_id!), {
      ...session,
      lastUsage: toNonNullableUsage(frame.message.usage),
      model: frame.message.model,
    });
  }
  if (frame.type === "system" && frame.subtype === "compact_boundary") {
    return withSession(
      state,
      asSessionId(frame.session_id!),
      withPostTokens(session, frame.compact_metadata.post_tokens),
    );
  }
  if (frame.type === "result") {
    const report = resultReport(frame);
    // A result's 0 does not replace a known total: the SDK type docs say
    // a crash or startup-error result may carry zeroes (no test produces
    // one). A session with no total takes it: the result of a `/clear`
    // turn reports a true 0 (tests/sdk/session-totals.test.ts). A
    // `cost-state` entry has no such guard: the CLI saves one only from
    // a ledger that belongs to the session.
    const sessionTotals =
      report.sessionTotals.totalCostUsd === 0 &&
      session.sessionTotals !== undefined
        ? session.sessionTotals
        : report.sessionTotals;
    return withSession(
      {
        ...state,
        modelFacts: { ...state.modelFacts, ...report.modelFacts },
      },
      asSessionId(frame.session_id),
      { ...session, sessionTotals },
    );
  }
  return state;
}

/** post_tokens is the compacted context size; represented as a pure
 *  input_tokens usage so consumers summing the input-side counters
 *  (footer, set-context's preTokensOf) read back exactly post_tokens.
 *  Without it the old lastUsage describes the superseded context, so it
 *  is dropped rather than kept wrong. */
function withPostTokens(
  session: SessionState,
  postTokens: number | undefined,
): SessionState {
  if (postTokens === undefined) {
    const { lastUsage: _lastUsage, ...withoutUsage } = session;
    return withoutUsage;
  }
  return {
    ...session,
    lastUsage: {
      input_tokens: postTokens,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    } as NonNullableUsage,
  };
}
