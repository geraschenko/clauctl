/**
 * Request *semantics* of the clauctl protocol: what each request type means, done to the
 * daemon's moving parts. The neighboring seams: protocol-server.ts is transport
 * (framing, hello, response routing) and knows nothing about request types;
 * event-hub.ts is state and knows nothing about requests; this module turns
 * one into effects on the other. Deliberately a shallow relocation of the
 * dispatch switch, not a deep module — the leverage is that daemon.ts reads
 * as a composition root, and request semantics are testable through fake
 * deps without a real daemon. The deep request implementations live in
 * sibling module set-context.ts (boundary/rewind semantics).
 */

import type { EntryId } from "../ids.ts";
import type { Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { isIdle, settled } from "../agent-state/index.ts";
import { settingsSeed, type PersistedOptions } from "../options.ts";
import type { SessionEntry } from "../session/file.ts";
import {
  applyMutation,
  persistedOptionsAfter,
  runRead,
} from "./sdk-passthrough.ts";
import {
  ENTRY_PAYLOADS,
  isControlMutation,
  isControlRead,
  parseSetContextRequest,
  type GetContextResponse,
  type EntryPayload,
  isGetEntriesByIds,
  type SdkControlApplied,
  type SdkControlMutation,
  type ProtocolRequestRecord,
  type ProtocolResponse,
  type GetEntriesResponse,
  type SubscribeAttachment,
  type SubscribeResponse,
  type SubscribeWithHistoryResponse,
} from "../protocol/index.ts";
import type { EventHub } from "./event-hub.ts";
import {
  validatePermissionResult,
  type PermissionBroker,
} from "./permission-broker.ts";
import type { RwGate } from "./rw-gate.ts";
import { RESPONSE_SENT, type ProtocolConnection } from "./protocol-server.ts";
import { createSetContextHandler, type SetContextDeps } from "./set-context.ts";
import type { TurnQueue } from "./turn-queue.ts";

export interface RequestHandlerDeps extends SetContextDeps {
  /** The current Query — replaced by set-context, so resolved per use. */
  getQuery(): Query;
  /** Compact-path pushes only; ordinary messages go through
   *  events.deliverUserMessage. Replaced alongside the Query. */
  getTurnQueue(): TurnQueue;
  /** The daemon log; the sink for corrupt-session-file diagnostics. */
  log(message: string): void;
  /** Mutation persistence; the write itself is queued by daemon.ts. */
  getPersistedOptions(): PersistedOptions;
  setPersistedOptions(options: PersistedOptions): void;
  /** Register a live attacher; returns the deregister, wired to connection
   *  close. Implemented by daemon.ts (record write + audit). */
  registerAttachment(info: SubscribeAttachment): () => void;
  /** The request gate, shared with the tracked log's switch worker and the
   *  shutdown drain (daemon.ts owns it). */
  gate: RwGate;
  /** Pending permission asks (daemon.ts owns it; the Query's canUseTool
   *  feeds it). */
  permissionBroker: PermissionBroker;
}

/**
 * The controlApplied payload for a mutation (see SdkControlApplied): an
 * apply-flag-settings `effortLevel: null` clears the flag tier, so the
 * concrete post-clear level is resolved here — the same precedence as the
 * daemon's AgentState seed: an explicit spawn `--effort` wins, else the
 * settings cascade. Null survives only when neither specifies a level (the
 * CLI then uses its model-dependent default, which clauctl does not model).
 */
async function appliedRequest(
  request: SdkControlMutation,
  persisted: PersistedOptions,
  cwd: string,
): Promise<SdkControlApplied> {
  if (
    request.type !== "apply-flag-settings" ||
    request.settings.effortLevel !== null
  ) {
    return request;
  }
  const settings = await settingsSeed(persisted, cwd);
  return {
    ...request,
    settings: {
      ...request.settings,
      effortLevel: persisted.effort ?? settings.effortLevel ?? null,
    },
  };
}

function parseEntryPayload(value: unknown): EntryPayload {
  if (!ENTRY_PAYLOADS.includes(value as EntryPayload)) {
    throw new Error(
      `payload must be one of ${ENTRY_PAYLOADS.join("/")}, got ${JSON.stringify(value)}`,
    );
  }
  return value as EntryPayload;
}

/** Requests served from the tracker (get-entries, get-context, set-context;
 *  docs/specs/session-tracker.md, "Data flow"): settle outside
 *  the gate, acquire, and re-check — a switch or set-context that landed
 *  while waiting for the gate may have unsettled the state again. */
async function acquireSettled(
  eventHub: EventHub,
  acquire: () => Promise<() => void>,
): Promise<() => void> {
  while (true) {
    await eventHub.whenSettled();
    const release = await acquire();
    if (settled(eventHub.agentState)) {
      return release;
    }
    release();
  }
}

export function createRequestHandler(
  deps: RequestHandlerDeps,
): (
  request: ProtocolRequestRecord,
  connection: ProtocolConnection,
) => Promise<unknown> {
  const { eventHub, gate } = deps;
  // The gate serializes set-context (the writer) against everything
  // Query-bound. Request dispatch is deliberately concurrent, so an idle
  // check alone is a moment-in-time read; the gate guarantees no request
  // touches the old Query during teardown/replacement. While set-context
  // holds (or awaits) the gate, Query-bound arrivals error and file reads
  // wait.
  // Daemon policy, separate from the gate: a concurrent set-context errors
  // instead of queueing. Checked-and-set synchronously, so two arrivals
  // cannot both pass.
  let contextChangeInProgress = false;

  // After a restart failure the daemon has no live Query; Query-bound
  // requests error until a subsequent set-context (or daemon restart)
  // reconstructs it. File reads keep working.
  let queryAvailable = true;

  const handleSetContext = createSetContextHandler(deps, {
    acquireSettledExclusive: () =>
      acquireSettled(eventHub, () => gate.awaitExclusive()),
    setQueryAvailable: (available) => {
      queryAvailable = available;
    },
  });

  /** Query-bound operations: gate shared, and refuse while no Query is up.
   *  The flag check comes first so its message reaches the client; the
   *  gate's own tryShared refusal is unreachable while the flag is honest
   *  (set-context only holds the gate inside its flag window). */
  const acquireQuery = (): (() => void) => {
    if (!queryAvailable) {
      throw new Error("query restart failed; retry set-context");
    }
    if (contextChangeInProgress) {
      throw new Error("context change in progress");
    }
    return gate.tryShared();
  };

  const controlApplied = async (
    mutation: SdkControlMutation,
  ): Promise<void> => {
    // The rest-over-a-union needs the cast; the payload is the mutation as
    // applied, minus the transport id the request record carried.
    const { id: _id, ...request } = mutation as SdkControlMutation & {
      id?: string;
    };
    eventHub.emit({
      kind: "controlApplied",
      request: await appliedRequest(
        request as SdkControlMutation,
        deps.getPersistedOptions(),
        deps.cwd,
      ),
    });
  };

  // Request dispatch is deliberately concurrent (a get-context blocked on a
  // transcript flush must not stall the interrupt that would end the turn),
  // so the mutation branch's
  // read-modify-write of the persisted options — spanning awaits — would
  // lose updates if two mutations were in flight. Chaining restores the actor
  // property for mutations only; they never wait on daemon state, so the
  // chain cannot deadlock.
  let mutationChain: Promise<unknown> = Promise.resolve();

  /** Answers a subscribe request and attaches the connection's event
   *  sink. Capturing the response data, writing the response and
   *  attaching the sink happen in one synchronous section, so the
   *  subscriber gets every event after the seed exactly once.
   *
   *  It writes the response itself and returns RESPONSE_SENT. The generic
   *  respond path runs in a later microtask, and an event emitted before
   *  then would reach the wire ahead of the response. The attachment is
   *  registered last, so a failed capture leaves nothing registered. */
  const subscribeConnection = (
    request: { id: string; attachment?: unknown },
    connection: ProtocolConnection,
    captureResponseData: () => SubscribeResponse,
  ): typeof RESPONSE_SENT => {
    // The socket casts untrusted JSON; validate the optional attachment
    // before any side effect (a malformed one rejects the request).
    let attachment: SubscribeAttachment | undefined;
    if (request.attachment !== undefined) {
      const { pid, client } = request.attachment as {
        pid?: unknown;
        client?: unknown;
      };
      if (typeof pid !== "number" || typeof client !== "string") {
        throw new Error(
          "subscribe: attachment must be { pid: number, client: string }",
        );
      }
      attachment = { pid, client };
    }
    const response: ProtocolResponse = {
      id: request.id,
      ok: true,
      data: captureResponseData(),
    };
    connection.write(`${JSON.stringify(response)}\n`);
    const unsubscribe = eventHub.subscribe((event) =>
      connection.write(`${JSON.stringify({ event })}\n`),
    );
    connection.onClose(unsubscribe);
    // Connection close counts as detach — the daemon-side registration is
    // what catches kill -9'd attachers.
    if (attachment !== undefined) {
      connection.onClose(deps.registerAttachment(attachment));
    }
    return RESPONSE_SENT;
  };

  return async (
    request: ProtocolRequestRecord,
    connection: ProtocolConnection,
  ): Promise<unknown> => {
    // The Query passthrough, delegated to sdk-passthrough.ts: mutations emit
    // controlApplied and are merged into the persisted options
    // (persistedOptionsAfter); reads emit nothing.
    if (isControlMutation(request)) {
      const releaseQuery = acquireQuery();
      const run = async (): Promise<unknown> => {
        const { response, appliedMutation } = await applyMutation(
          deps.getQuery(),
          request,
        );
        await controlApplied(appliedMutation);
        const persisted = await persistedOptionsAfter(
          appliedMutation,
          deps.getPersistedOptions(),
        );
        if (persisted !== undefined) {
          deps.setPersistedOptions(persisted);
        }
        return response;
      };
      // Run after the previous mutation regardless of its outcome; a failed
      // mutation rejects its own requester without poisoning the chain.
      const result = mutationChain.then(run, run);
      mutationChain = result.catch(() => undefined);
      try {
        return await result;
      } finally {
        releaseQuery();
      }
    }
    if (isControlRead(request)) {
      const releaseQuery = acquireQuery();
      try {
        return await runRead(deps.getQuery(), request);
      } finally {
        releaseQuery();
      }
    }
    switch (request.type) {
      case "prompt": {
        const releaseQuery = acquireQuery();
        try {
          const content = request.content;
          const trimmed = typeof content === "string" ? content.trim() : "";
          if (trimmed === "/compact" || trimmed.startsWith("/compact ")) {
            // Compaction is only valid while Idle; never queued behind turns.
            if (!isIdle(eventHub.agentState)) {
              throw new Error("/compact requires an idle assistant");
            }
            const message: SDKUserMessage = {
              type: "user",
              message: { role: "user", content },
              parent_tool_use_id: null,
              // Absent origin fails closed at strict isHuman() trust gates
              // (Origin declaration); this request came from the user CLI.
              origin: { kind: "human" },
            };
            // Compaction deliberately bypasses the queue model: pushed to the
            // TurnQueue directly and announced via its own event.
            deps.getTurnQueue().push(message);
            eventHub.emit({ kind: "compactSent", message });
            return undefined;
          }
          const message: SDKUserMessage = {
            type: "user",
            message: { role: "user", content },
            parent_tool_use_id: null,
            // Absent origin fails closed at strict isHuman() trust gates
            // (Origin declaration); socket prompt requests are user input.
            origin: { kind: "human" },
            ...(request.priority !== undefined && {
              priority: request.priority,
            }),
            ...(request.shouldQuery === false && { shouldQuery: false }),
          };
          // An acceptance receipt, not a delivery claim: a demotable
          // message's fate is unknown at accept time, and blocking until the
          // next boundary could hang for minutes. The queued/dequeued events
          // on the stream are the truth; the id lets the submitter recognize
          // its own dequeue there.
          return { id: eventHub.deliverUserMessage(message) };
        } finally {
          releaseQuery();
        }
      }
      case "interrupt": {
        const releaseQuery = acquireQuery();
        try {
          const receipt = await deps.getQuery().interrupt();
          eventHub.emit({ kind: "interruptSent" });
          // The SDK (0.3.250 through 0.3.337, tests/sdk/interrupt-queue.test.ts)
          // returns the still-queued receipt when the bundled CLI advertises
          // interrupt_receipt_v1; preserve the Query passthrough.
          return receipt;
        } finally {
          releaseQuery();
        }
      }
      // Not Query-bound: the broker settles a promise the SDK holds, and a
      // teardown cancels every ask itself, so no gate is taken.
      case "permission-response": {
        if (typeof request.toolUseId !== "string") {
          throw new Error("permission-response: toolUseId must be a string");
        }
        const decision = validatePermissionResult(request.decision);
        if (
          request.feedback !== undefined &&
          typeof request.feedback !== "string"
        ) {
          throw new Error("permission-response: feedback must be a string");
        }
        // Empty feedback is no feedback, so `--feedback "$TEXT"` works
        // whatever $TEXT holds.
        const feedback = request.feedback === "" ? undefined : request.feedback;
        if (feedback !== undefined && decision.behavior !== "allow") {
          throw new Error(
            "permission-response: feedback is for an allow; a deny carries its text in decision.message",
          );
        }
        deps.permissionBroker.respond(request.toolUseId, decision, feedback);
        return undefined;
      }
      case "get-context":
      case "get-entries": {
        // The socket casts untrusted JSON: the payload selector is checked
        // before anything is served.
        const includeEntries =
          !isGetEntriesByIds(request) &&
          parseEntryPayload(request.payload) === "full";
        // No tracker: nothing announced or scanned yet (a fresh agent, or a
        // resume whose file is missing) — nothing to serve.
        const release = await acquireSettled(eventHub, () =>
          gate.awaitShared(),
        );
        try {
          const tracker = deps.trackedLog.tracker;
          const entriesFor = (entryIds: readonly EntryId[]): SessionEntry[] =>
            tracker === undefined ? [] : tracker.payloads(entryIds);
          if (isGetEntriesByIds(request)) {
            return entriesFor(request.entryIds);
          }
          if (request.type === "get-entries") {
            const entryIds = tracker?.entryIdsAfter(request.since) ?? [];
            const snapshot: GetEntriesResponse = {
              entryIds: [...entryIds],
              ...(includeEntries && { entries: entriesFor(entryIds) }),
              leaf: tracker?.leaf ?? null,
            };
            return snapshot;
          }
          const tip = request.at ?? tracker?.leaf ?? null;
          const refs = tip === null ? [] : (tracker?.contextAt(tip) ?? []);
          const slice: GetContextResponse = {
            refs: [...refs],
            ...(includeEntries && {
              entries: entriesFor(refs.map((ref) => ref.entryId)),
            }),
          };
          return slice;
        } finally {
          release();
        }
      }
      case "set-context": {
        // The socket casts untrusted JSON; the one destructive command is
        // parsed explicitly before any teardown.
        const parsed = parseSetContextRequest(
          request as unknown as Record<string, unknown>,
        );
        if (contextChangeInProgress) {
          throw new Error("context change in progress");
        }
        contextChangeInProgress = true;
        try {
          return await handleSetContext(parsed);
        } finally {
          contextChangeInProgress = false;
        }
      }
      case "subscribe":
        return subscribeConnection(request, connection, () => ({
          seed: eventHub.agentState,
        }));
      case "subscribe-with-history":
        // At every synchronous point, the tracker's entries are exactly
        // those the state's file session has observed, so this needs no
        // settle wait and no gate. Pinned by "subscribe-with-history
        // returns exactly the entries already emitted as events, at every
        // event of a scan and a drain" (request-handlers.test.ts).
        return subscribeConnection(
          request,
          connection,
          (): SubscribeWithHistoryResponse => {
            const tracker = deps.trackedLog.tracker;
            return {
              seed: eventHub.agentState,
              historyEntries:
                tracker === undefined
                  ? []
                  : tracker.payloads(tracker.entryIdsAfter(undefined)),
            };
          },
        );
    }
    // The socket casts untrusted JSON, so an unrecognized type (e.g. a legacy
    // request from an old CLI) reaches this point despite the exhaustive
    // static types; reject it explicitly rather than answer `ok: true` for a
    // request the daemon never performed.
    throw new Error(
      `unknown request type: ${(request as { type: string }).type}`,
    );
  };
}
