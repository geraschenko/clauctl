/**
 * set-context semantics: the one request that replaces the Query. Reshapes
 * the agent's effective context by appending a compact-boundary entry and
 * restarting the Query on the mutated file — the mechanism derisked in
 * docs/derisk/compact-boundary-injection/FINDINGS.md and specified in
 * docs/specs/session-tree-and-set-context.md (rewind mode and the
 * boundary's logicalParentUuid per docs/specs/context-tree.md).
 *
 * Probe ids in comments (e.g. P9 a, P10) cite the experiments in
 * docs/derisk/compact-boundary-injection/FINDINGS.md that established each
 * behavior.
 */

import { newEntryId, type EntryId, type SessionId } from "../ids.ts";
import type { NonNullableUsage } from "@anthropic-ai/claude-agent-sdk";
import { isQuiescent, getLastUsage } from "../agent-state/index.ts";
import { invalidRelinkReason } from "../tree/relink.ts";
import {
  isThinkingOnlyEntry,
  isToolCallEntry,
  isToolResultEntry,
  toolCallIdsOf,
} from "../session/entry-predicates.ts";
import { apiMessageIndex } from "../tree/api-message-index.ts";
import { matchPreservedList } from "../tree/context-tree.ts";
import type {
  SetContextRequest,
  SetContextResponse,
} from "../protocol/index.ts";
import { parseTreeNodeRef } from "../tree/nodes.ts";
import {
  appendSessionEntries,
  appendedEntryToSdkMessage,
  entriesById,
  type SessionEntry,
} from "../session/file.ts";
import type { EventHub } from "./event-hub.ts";
import type { TrackedSessionLog } from "./tracked-session-log.ts";

/** compactMetadata.preTokens for a boundary being appended now: the full
 *  context footprint of the last assistant message — input + cache creation
 *  + cache read + output; 0 when no usage has been observed. */
const preTokensOf = (usage: NonNullableUsage | undefined): number =>
  usage === undefined
    ? 0
    : usage.input_tokens +
      usage.cache_creation_input_tokens +
      usage.cache_read_input_tokens +
      usage.output_tokens;

export type NormalizePreservedUuidsResult =
  | { ok: true; entryIds: EntryId[]; completionEntryIds: EntryId[] }
  | { ok: false; reason: string };

/** Normalize or reject requested preserved uuids against the file: the
 *  boundary written from the result presents exactly this list — expansion
 *  adds nothing, sanitization drops nothing. Completes mismatched tool
 *  call/result pairs from the file (missing result inserted immediately
 *  after its call, missing call immediately before its result), reporting
 *  what it added; fail-closed rejects lists completion cannot fix (either
 *  half of a pair nonexistent in the file; thinking-only API message
 *  groups; relink-invalid shapes — duplicates, unknown uuids — delegated
 *  to invalidRelinkReason so the check exists in one place). Rejection
 *  philosophy: a caller who really wants an entry dropped should send a
 *  shorter list that omits it explicitly. */
export function normalizePreservedUuids(
  requested: EntryId[],
  byEntryId: Map<EntryId, SessionEntry>,
): NormalizePreservedUuidsResult {
  // Relink validity exactly as the loader will judge the written boundary.
  // The synthetic anchor keeps the anchor-in-uuids rule out of play:
  // buildBoundaryEntries mints a fresh anchor uuid, so that shape is
  // unproducible here.
  const relinkReason = invalidRelinkReason(new Set(byEntryId.keys()), {
    entryId: newEntryId(),
    preservedMessages: { anchorUuid: newEntryId(), uuids: requested },
  });
  if (relinkReason !== undefined) {
    const rationale = relinkReason.startsWith("duplicated uuid")
      ? " — the loader's relink rewrites parents over a uuid-keyed map, so" +
        " a repeated uuid clobbers its earlier reparenting: everything" +
        " before the duplicate's second-to-last occurrence is functionally" +
        " deleted and the rest keeps a parent cycle. A duplicate cannot" +
        ' mean "this message twice"; if the deletion is what you want,' +
        " send the shorter list explicitly"
      : "";
    return { ok: false, reason: `${relinkReason}${rationale}` };
  }

  const { entriesByApiMessageId, resultsByCallEntryId } = apiMessageIndex([
    ...byEntryId.values(),
  ]);
  const requestedSet = new Set(requested);

  // Rejections up front, so placement below cannot fail. Only requested
  // entries can reject: a pulled-in call has at least the requested result
  // that pulled it in, and a pulled-in result's call is the entry being
  // placed.
  for (const entryId of requested) {
    const entry = byEntryId.get(entryId)!; // membership checked by the relink gate
    if (isToolResultEntry(entry)) {
      const callEntryId = entry.parentUuid;
      if (callEntryId == null || !byEntryId.has(callEntryId)) {
        return {
          ok: false,
          reason:
            `tool result ${entryId} has no call entry in the file — ` +
            "its parent is missing, so the pair cannot be completed; " +
            "omit the result explicitly",
        };
      }
    } else if (
      isToolCallEntry(entry) &&
      (resultsByCallEntryId.get(entryId) ?? []).length === 0
    ) {
      return {
        ok: false,
        reason:
          `tool call ${entryId} (${toolCallIdsOf(entry).join(", ")}) has ` +
          "no tool_result anywhere in the file (killed turn) — the loader " +
          "would silently drop the call entry or answer it with a synthetic " +
          "error result; omit it explicitly",
      };
    }
  }

  // Sets are insertion-ordered, so each doubles as the output sequence and
  // its own fast containment check; the relink gate already rejected
  // duplicates, so add() never silently collapses two requests.
  const normalizedEntryIds = new Set<EntryId>();
  const completionEntryIds = new Set<EntryId>();
  /** Place the entry, first pulling in the missing half of any tool pair:
   *  a result's call goes immediately before it, a call's results
   *  immediately after — otherwise the written list still splits the pair.
   *  A dependency that was itself requested is left for its own turn in
   *  the loop below, so the requested order passes through verbatim. */
  const place = (entryId: EntryId): void => {
    if (normalizedEntryIds.has(entryId)) {
      return;
    }
    const entry = byEntryId.get(entryId)!;
    if (isToolResultEntry(entry)) {
      const callEntryId = entry.parentUuid!; // validated above
      if (!requestedSet.has(callEntryId)) {
        place(callEntryId);
      }
    }
    normalizedEntryIds.add(entryId);
    if (!requestedSet.has(entryId)) {
      completionEntryIds.add(entryId);
    }
    if (isToolCallEntry(entry)) {
      for (const resultId of resultsByCallEntryId.get(entryId) ?? []) {
        if (!requestedSet.has(resultId)) {
          place(resultId);
        }
      }
    }
  };
  for (const entryId of requested) {
    place(entryId);
  }

  // Thinking-only API-message groups after completion: the loader drops such
  // turns whole (p19; see file comment), so their presented context would
  // silently diverge from the preserved list.
  for (const [apiMessageId, members] of entriesByApiMessageId) {
    const included = members.filter((memberId) =>
      normalizedEntryIds.has(memberId),
    );
    if (
      included.length > 0 &&
      included.every((memberId) =>
        isThinkingOnlyEntry(byEntryId.get(memberId)!),
      )
    ) {
      return {
        ok: false,
        reason:
          `the list keeps only thinking entries of API message ` +
          `${apiMessageId} — the loader drops thinking-only turns whole; ` +
          "omit them explicitly",
      };
    }
  }
  // An id-less thinking-only assistant is its own group: every real
  // assistant entry records its API message id, but SessionEntry cannot
  // guarantee one, and the loader's sanitizer groups by
  // `apiMessageIdOf(entry) ?? uuid` — it would drop such an entry, so
  // accepting it here would silently diverge.
  for (const entryId of normalizedEntryIds) {
    const entry = byEntryId.get(entryId)!;
    if (
      entry.type === "assistant" &&
      (entry.message as { id?: string } | undefined)?.id === undefined &&
      isThinkingOnlyEntry(entry)
    ) {
      return {
        ok: false,
        reason:
          `thinking-only entry ${entryId} — the loader drops ` +
          "thinking-only turns whole; omit it explicitly",
      };
    }
  }
  return {
    ok: true,
    entryIds: [...normalizedEntryIds],
    completionEntryIds: [...completionEntryIds],
  };
}

/**
 * Builds boundary (+ summary) entries per the known-working recipe
 * (FINDINGS.md "The known-working recipe"). Pure construction split from the
 * write so tests can inspect entries without a filesystem.
 *
 * The stamp boilerplate (userType, entrypoint, gitBranch, …) carries
 * plausible placeholder values copied from the proven recipe, not live
 * metadata: ablation showed only compactMetadata and a valid uuids list
 * matter to the loader, and none of these fields were individually ablated,
 * so we keep writing what was tested. Of the recipe's compactMetadata token
 * counts only the required `preTokens` is written, from real usage —
 * `durationMs`/`postTokens` are optional and would be made up, and someone
 * might plausibly trust them.
 */
export function buildBoundaryEntries(params: {
  sessionId: SessionId;
  cwd: string;
  entryIds: EntryId[];
  /** Written as the up_to summary: the boundary's anchor, so the context
   *  reads summary first, then uuids. */
  summaryText?: string;
  /** Recorded as the boundary's logicalParentUuid (tree anchoring). */
  logicalParentUuid: EntryId | null;
  /** The version stamp; when the daemon has not observed the CLI's version,
   *  falls back to the recipe's proven constant. */
  version: string | undefined;
  /** compactMetadata.preTokens: the context size this boundary supersedes;
   *  0 when unknown. */
  preTokens: number;
}): { entries: SessionEntry[]; response: SetContextResponse } {
  const boundaryEntryId = newEntryId();
  const summaryEntryId =
    params.summaryText !== undefined ? newEntryId() : undefined;
  const stamp = {
    isSidechain: false,
    timestamp: new Date().toISOString(),
    userType: "external",
    entrypoint: "sdk-cli",
    cwd: params.cwd,
    sessionId: params.sessionId,
    version: params.version ?? "2.1.211",
    gitBranch: "HEAD",
  };
  const boundary: SessionEntry = {
    ...stamp,
    parentUuid: null,
    logicalParentUuid: params.logicalParentUuid,
    type: "system",
    subtype: "compact_boundary",
    content: "Conversation compacted",
    isMeta: false,
    uuid: boundaryEntryId,
    level: "info",
    compactMetadata: {
      trigger: "manual",
      preTokens: params.preTokens,
      preservedMessages: {
        anchorUuid: summaryEntryId ?? boundaryEntryId,
        uuids: params.entryIds,
        allUuids: params.entryIds,
      },
    },
  };
  const entries: SessionEntry[] = [boundary];
  if (summaryEntryId !== undefined) {
    entries.push({
      ...stamp,
      parentUuid: boundaryEntryId,
      type: "user",
      message: { role: "user", content: params.summaryText },
      isVisibleInTranscriptOnly: true,
      isCompactSummary: true,
      uuid: summaryEntryId,
    });
  }
  return {
    entries,
    response: {
      boundaryEntryId,
      ...(summaryEntryId !== undefined && { summaryEntryId }),
    },
  };
}

/** The daemon services set-context uses; `RequestHandlerDeps` extends it. */
export interface SetContextDeps {
  eventHub: EventHub;
  /** The agent's working directory (settings cascade root). */
  cwd: string;
  /** The session jsonl path for a session id (configDir + cwd baked in). */
  sessionFilePath(sessionId: SessionId): string;
  /** The tracked file's tracker (read after acquiring the gate: a switch
   *  replaces it) and the follower drain set-context needs. */
  trackedLog: TrackedSessionLog;
  /** Ends the TurnQueue and waits for the Query stream to complete — the
   *  SDK's cleanup awaits the child's exit (FINDINGS.md P7). */
  teardownQuery(): Promise<void>;
  /** Builds a fresh TurnQueue + Query resuming the session and rewires the
   *  daemon's reader loop onto it. */
  restartQuery(resumeSessionId: string): Promise<void>;
}

/** The daemon state set-context shares with the rest of request handling:
 *  the settle-then-acquire of the reader/writer gate, taken exclusively,
 *  and the slot it writes (query availability after a failure past
 *  teardown). The concurrent-set-context policy flag stays at the dispatch
 *  site — it wraps this handler, not the other way around. */
export interface SetContextShared {
  acquireSettledExclusive(): Promise<() => void>;
  setQueryAvailable(available: boolean): void;
}

export function createSetContextHandler(
  deps: SetContextDeps,
  shared: SetContextShared,
): (parsed: SetContextRequest) => Promise<SetContextResponse> {
  const { eventHub } = deps;

  return async (parsed: SetContextRequest): Promise<SetContextResponse> => {
    const releaseGate = await shared.acquireSettledExclusive();
    try {
      // Eligibility, checked under the gate: nothing running anywhere (a
      // Query restart kills every live task), nothing queued (a dequeued
      // prompt not yet in the file is pending on `query`, which the settled
      // gate waits out). No implicit waiting — callers can
      // `clauctl wait --until quiescent` first.
      const state = eventHub.agentState;
      if (!isQuiescent(state) || state.queuedMessages.length > 0) {
        throw new Error(
          "set-context requires a quiescent assistant (idle, no live tasks) with an empty queue",
        );
      }
      // The boundary goes into the tracked file and the query resumes it,
      // so the two must agree; mid-switch there is no one file to change.
      const sessionId = state.fileSessionId;
      const tracker = deps.trackedLog.tracker;
      if (sessionId === undefined || tracker === undefined) {
        throw new Error("set-context: no session yet");
      }
      if (
        state.querySessionId !== undefined &&
        state.querySessionId !== sessionId
      ) {
        throw new Error("set-context: session switch in progress; retry");
      }
      // Validation reads the complete entries by range: pair completion and
      // thinking-group checks need every entry's tool ids and message id,
      // which the tracker does not index. A possible optimization is for
      // SessionTracker to index call/result pairings and message ids so
      // set-context reads nothing here.
      const byEntryId = entriesById(
        tracker.payloads(tracker.entryIdsAfter(undefined)),
      );
      const contextTree = tracker.contextTree;

      // Rewind is sugar for an explicit list (P9 a; see file comment): both
      // forms write a boundary through the same normalization and checks.
      // An empty uuids list without a summary is a deliberate context reset
      // (P10; see file comment): the boundary preserves nothing and the
      // loader honors it as an empty context.
      const { requested, summaryText } =
        "entryIds" in parsed
          ? { requested: parsed.entryIds, summaryText: parsed.summaryText }
          : {
              requested: [
                ...contextTree
                  .contextAt(parsed.rewindTo)
                  .map((ref) => ref.entryId),
                ...(parsed.append ?? []),
              ],
              summaryText: undefined,
            };
      const normalized = normalizePreservedUuids(requested, byEntryId);
      if (!normalized.ok) {
        throw new Error(`set-context: ${normalized.reason}`);
      }
      // logicalParentUuid is the CLI's uuid-typed file field, so a branch
      // point X@B is recorded as bare X; the display tree re-derives the
      // exact occurrence from the list. No hidden set: the daemon builds no
      // display tree.
      const branchPoint = matchPreservedList(
        contextTree,
        normalized.entryIds,
        summaryText !== undefined,
        contextTree.parentMap,
        new Set(),
      )?.branchPoint;
      const built = buildBoundaryEntries({
        sessionId,
        cwd: deps.cwd,
        entryIds: normalized.entryIds,
        ...(summaryText !== undefined && { summaryText }),
        logicalParentUuid:
          branchPoint === undefined
            ? null
            : parseTreeNodeRef(branchPoint).entryId,
        version: state.claudeCodeVersion,
        preTokens: preTokensOf(getLastUsage(state)),
      });
      await deps.teardownQuery();
      // Past teardown there is no Query; any failure leaves the daemon
      // query-unavailable until a later set-context restarts it.
      try {
        appendSessionEntries(deps.sessionFilePath(sessionId), built.entries);
        // Announced before the drain that delivers it: the append is a
        // query-side observation (the daemon wrote it), which the drain's
        // session observation then resolves — the tracker pushes the
        // boundary and emits its contextChanged inside the drain.
        for (const entry of built.entries) {
          eventHub.emit({
            kind: "sessionAppended",
            message: appendedEntryToSdkMessage(entry),
          });
        }
        deps.trackedLog.drain();
      } catch (error) {
        shared.setQueryAvailable(false);
        throw new Error(
          `set-context: append/drain failed; retry set-context: ${String(error)}`,
        );
      }
      try {
        await deps.restartQuery(sessionId);
      } catch (error) {
        shared.setQueryAvailable(false);
        throw new Error(
          `query restart failed; retry set-context (boundary already appended): ${String(error)}`,
        );
      }
      shared.setQueryAvailable(true);
      return normalized.completionEntryIds.length > 0
        ? {
            ...built.response,
            completionEntryIds: normalized.completionEntryIds,
          }
        : built.response;
    } finally {
      releaseGate();
    }
  };
}
