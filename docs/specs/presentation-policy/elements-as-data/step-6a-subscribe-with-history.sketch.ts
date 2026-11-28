/**
 * Usage sketch for step-6a-subscribe-with-history.md: the complete type
 * design, then the call sites that use it. Not compiled; bodies are the
 * real callers' code as it will read. Frictions are in the spec.
 */

// ───────────────────────── protocol (core/protocol) ─────────────────────────

/** `subscribe` response. */
export interface SubscribeResponse {
  /** The daemon's state with every event before the subscription folded
   *  in; the subscriber folds the events that follow onto it. */
  seed: AgentState;
}

/** `subscribe-with-history` response. `seed` and `historyEntries` are
 *  captured in one synchronous section, so the entries are exactly those
 *  `seed`'s file session has observed. */
export interface SubscribeWithHistoryResponse extends SubscribeResponse {
  /** Every uuid-bearing entry of the tracked file, in file order; empty
   *  before the first file. */
  historyEntries: SessionEntry[];
}

type ProtocolRequest =
  // … unchanged requests, and:
  // Response data: SubscribeResponse (was a bare AgentState).
  | { type: "subscribe"; attachment?: SubscribeAttachment }
  // Response data: SubscribeWithHistoryResponse; then events, as `subscribe`.
  | { type: "subscribe-with-history"; attachment?: SubscribeAttachment };

export const PROTOCOL_VERSION = 6; // was 5

// ───────────────────── protocol client (core/protocol-client) ─────────────────────

/** A subscription whose seed comes with the history entries it reflects. */
export interface AgentEventSubscriptionWithHistory extends AgentEventSubscription {
  readonly historyEntries: readonly SessionEntry[];
}

declare class ProtocolClient {
  subscribe(attachment?: SubscribeAttachment): Promise<AgentEventSubscription>;
  /** Single-use and exclusive with `subscribe`, like it. */
  subscribeWithHistory(
    attachment?: SubscribeAttachment,
  ): Promise<AgentEventSubscriptionWithHistory>;
  // requestWithEventCount stays: tail uses it until 6b.
}

// ─────────────────── resolved nodes (core/resolution-buffer) ───────────────────

export type ResolvedNode =
  HistoryResolvedNode | PendingAtSeedResolvedNode | SubscriptionResolvedNode;

/** A history entry whose node was resolved at the seed. It has no state:
 *  no step of this subscription resolved it. */
export interface HistoryResolvedNode {
  readonly kind: "history";
  readonly entry: SessionEntry;
}

/** A node that pended in the seed's merge, on either stream, reported when
 *  the merge resolves it. This subscriber may have missed some of its
 *  events: it holds what the subscriber did get. */
export interface PendingAtSeedResolvedNode {
  readonly kind: "pendingAtSeed";
  readonly id: UUID;
  /** The history entry the node owns (`entryOwnerNode`): the file
   *  delivered it before the subscribe. Never beside a `sessionEvent`. */
  readonly historyEntry?: SessionEntry;
  /** The event each stream observed under the node since the seed. */
  readonly queryEvent?: AgentEvent;
  readonly sessionEvent?: AgentEvent;
  /** The state of the step that resolved it. */
  readonly state: AgentState;
}

/** A node first observed after the seed, with the event each stream
 *  observed under it (`eventOwnerNode`, `eventStream`): every event of the
 *  node. A node id is unique within a stream, so there is at most one per
 *  stream. */
export interface SubscriptionResolvedNode {
  readonly kind: "subscription";
  readonly id: UUID;
  readonly queryEvent?: AgentEvent;
  readonly sessionEvent?: AgentEvent;
  readonly state: AgentState;
}

/** The entry that renders a resolved node, when it has one: `entry`,
 *  `historyEntry`, or the entry of a `sessionEntry` session event.
 *  Replaces `subscriptionEntry`. */
export declare function resolvedNodeEntry(
  resolvedNode: ResolvedNode,
): SessionEntry | undefined;

/** The events observed under a resolved node, query first. */
export declare function resolvedNodeEvents(
  resolvedNode: ResolvedNode,
): readonly AgentEvent[];

export type OnResolvedNode = (
  sessionId: UUID,
  resolvedNode: ResolvedNode,
) => void;

export declare class ResolutionBuffer {
  /** `seed` is the state the observed events continue from. Reports the
   *  history entries resolved at it, in file order, under
   *  `seed.fileSessionId`, before anything else; holds the rest.
   *  `historyEntries` is empty for a subscriber without them (an events
   *  JSONL replay). */
  constructor(
    seed: AgentState,
    historyEntries: readonly SessionEntry[],
    onResolvedNode: OnResolvedNode,
    onInvalid: OnInvalid,
  );
  /** Every event after the seed, in order, with the state the protocol
   *  client folded it to; reports the nodes that step resolved. */
  observe(event: AgentEvent, state: AgentState): void;
  /** The session's observed events whose node is not reported yet, in
   *  arrival order. */
  pendingEvents(sessionId: UUID): readonly AgentEvent[];
}

// Deleted: SessionHistory, emptyHistory, subscriptionEntry, HeldLiveEvents.

// ───────────────────────────── call sites ─────────────────────────────

// tui/interactive-mode/run-interactive.ts
async function runInteractive(
  client: ProtocolClient,
): Promise<InteractiveOutcome> {
  const { seed, historyEntries, events } = await client.subscribeWithHistory({
    pid: process.pid,
    client: "clauctl attach",
  });
  const interactiveMode = new InteractiveMode(
    ui,
    client,
    seed,
    historyEntries,
    startupWarnings,
    settings,
  );
  const pump = (async () => {
    for await (const { event, state } of events) {
      interactiveMode.handleEvent(event, state);
    }
  })();
  // … unchanged: race `interactiveMode.done` against the pump.
}

// tui/interactive-mode/interactive-mode.ts
class InteractiveMode {
  private readonly resolutionBuffer: ResolutionBuffer; // was `| undefined`

  constructor(
    ui,
    client,
    seedState: AgentState,
    historyEntries: readonly SessionEntry[],
    startupWarnings,
    settings,
  ) {
    // … build the UI from the seed, as today …
    for (const warning of startupWarnings) {
      this.transcript.addBanner({ text: warning, color: "warning" });
    }
    this.resolutionBuffer = new ResolutionBuffer(
      seedState,
      historyEntries,
      (sessionId, resolvedNode) => this.onResolvedNode(sessionId, resolvedNode),
      this.onInvalid,
    );
    // The history nodes just reported fed only the trees (onResolvedNode).
    this.renderHistory(); // the display path, then pendingEvents' arrival rendering
  }

  handleEvent(event: AgentEvent, state: AgentState): void {
    if (event.kind === "shutdown") {
      this.finish({ kind: "shutdown", reason: event.reason });
      return;
    }
    this.applyState(event, state);
    this.trackPrompts(event);
    if (!this.scanning) {
      this.renderArrival(event);
    }
    this.resolutionBuffer.observe(event, state);
    // … file-change reset, scan rebuild, requestRender: unchanged …
  }

  private onResolvedNode(sessionId: UUID, resolvedNode: ResolvedNode): void {
    this.sessionTrees.apply(sessionId, resolvedNode);
    if (resolvedNode.kind === "history") {
      return; // the constructor's renderHistory draws the display path
    }
    this.dequeuedPrompts.delete(resolvedNode.id);
    if (sessionId !== resolvedNode.state.querySessionId || this.scanning) {
      return;
    }
    if (
      resolvedNode.sessionEvent?.kind === "contextChanged" ||
      isUnidentifiedNode(resolvedNode)
    ) {
      this.rebuildTranscript();
    } else {
      this.transcript.resolve(resolvedNode); // takes any ResolvedNode
    }
  }
  // Deleted: heldLiveEvents, reloadHistory, releasedNotices (nothing is held, so
  // no node resolves while the transcript is closed to it).
}

/** Whether nothing says what the node was: it pended at the seed and
 *  every event of it went out before this subscriber subscribed. It may
 *  have been a `contextChanged`, which moves the display path: the daemon
 *  emits one right behind the entry that completes a boundary, and while
 *  that entry awaits its query echo the `contextChanged` pends behind it.
 *  The trees hold the path whatever the event was, so the caller rebuilds
 *  the transcript from them. */
function isUnidentifiedNode(
  resolvedNode: PendingAtSeedResolvedNode | SubscriptionResolvedNode,
): boolean {
  switch (resolvedNode.kind) {
    case "pendingAtSeed":
      return (
        resolvedNode.historyEntry === undefined &&
        resolvedNode.queryEvent === undefined &&
        resolvedNode.sessionEvent === undefined
      );
    case "subscription":
      return false;
  }
}

// view/element/transcript-elements.ts
class TranscriptElements {
  push(resolvedNode: ResolvedNode): NodeElements {
    const entry = resolvedNodeEntry(resolvedNode);
    const eventBuiltNotices =
      resolvedNodeEvents(resolvedNode).flatMap(eventNotices);
    // … model / permission-mode / entry notices and entry elements from `entry`, as today …
  }
}

// core/resolution-buffer/tests/harness.ts: the harness plays the protocol
// client, which is what pairs each event with its folded state.
class Harness {
  constructor(seed: AgentState, historyEntries: readonly SessionEntry[]) {}
  deliver(...events: AgentEvent[]): void {
    for (const event of events) {
      this.state = nextAgentState(this.state, event);
      this.buffer.observe(event, this.state);
    }
  }
}

// core/protocol-server/request-handlers.ts
function handleRequest(request, connection) {
  switch (request.type) {
    case "subscribe":
      return subscribeConnection(request, connection, () => ({
        seed: events.agentState,
      }));
    case "subscribe-with-history":
      return subscribeConnection(
        request,
        connection,
        (): SubscribeWithHistoryResponse => {
          const tracker = deps.trackedLog.tracker;
          return {
            seed: events.agentState,
            historyEntries:
              tracker === undefined
                ? []
                : tracker.payloads(tracker.uuidsAfter(undefined)),
          };
        },
      );
  }
}
/** In one synchronous section calls `captureResponseData`, writes the
 *  response and attaches the event sink; then registers the attachment. */
declare function subscribeConnection(
  request: { id: string; attachment?: unknown },
  connection: ProtocolConnection,
  captureResponseData: () => SubscribeResponse,
): typeof RESPONSE_SENT;

// core/protocol/agent-event.ts
/** The node an entry is content of: `eventOwnerNode` of its `sessionEntry`. */
export declare function entryOwnerNode(entry: SessionEntry): UUID;
