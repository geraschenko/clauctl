import {
  newEntryId,
  newNodeId,
  asEntryId,
  asSessionId,
  parseEntryId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import { stringField } from "../generated/util.ts";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  describeSession,
  isIdle,
  labeledAnomaly,
  nextAgentState,
  SETTLE_TIMEOUT_MS,
  sessionSettled,
  settled,
} from "../agent-state/index.ts";
import type {
  AgentState,
  MergeStream,
  TrackerAnomaly,
  AgentEvent,
  Unstamped,
  SdkFrame,
} from "../protocol/index.ts";
import type { AnomalyRecorder } from "./anomaly-bundle.ts";
import { unknownFrameClass } from "../protocol/index.ts";
import { unknownFrameAnomaly } from "./unknown-frame.ts";
import * as QueueModel from "./queue-model.ts";
import type { SessionTracker } from "./session-tracker.ts";

export interface EventHubOptions {
  /**
   * The state before the first event — the same seed-then-fold contract
   * subscribers follow. The daemon composes it from initialAgentState() and
   * the options/settings cascade (daemon.ts). Must be quiescent — idle with
   * empty queuedMessages — because the hub's queue model
   * always starts fresh; the constructor asserts this rather than silently
   * overwriting, so a disagreeing seed is a loud bug.
   */
  seed: AgentState;
  /**
   * Hands an accepted message to the SDK (wired to turnQueue.push). Called by
   * deliverUserMessage before the queued events are emitted, preserving the
   * push-before-emit order. Must not throw: the hub emits the queued events
   * assuming the push succeeded, so a throw after the side effect would leave
   * a delivered-but-unmodeled message (TurnQueue.push is non-throwing).
   */
  deliver: (message: SDKUserMessage) => void;
  /** The tracked file's tracker, read only at the dedup site. */
  tracker: () => SessionTracker | undefined;
  log: (message: string) => void;
  anomalies: AnomalyRecorder;
}

/** A pending settle wait: re-checked after every fold, rejected by its
 *  timer with `describe(state)` naming what is still pending. */
interface SettleWaiter {
  readonly condition: (state: AgentState) => boolean;
  readonly describe: (state: AgentState) => string;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

/**
 * The daemon's only mutable object for observable state — the single point
 * where every occurrence becomes an ordered event and its effects (broadcast,
 * state fold, queue model) are applied in one synchronous step. The heavy
 * logic lives in pure modules (next-agent-state.ts's fold, queue-model.ts's
 * decider); the hub is the atomic composition point: broadcast + fold + queue
 * model are one object because the emit/fold atomicity and model/queue
 * lockstep invariants need a single owner. State is a function of the
 * emitted stream by construction — an observer seeded with `agentState` can
 * always reconstruct it by running the same fold.
 *
 * The public surface keeps the invariants out of callers' hands: user/SDK
 * messages go through deliverUserMessage/observeSdkFrame so the queue
 * model sees them (the SDK never reports when a user message enters
 * context); everything else — daemon actions and session entries alike —
 * goes through `emit`; the constructor asserts a quiescent seed, so the
 * state and the fresh queue model cannot start in disagreement; the deliver
 * callback runs inside `deliverUserMessage`, so a delivered-but-unmodeled
 * (or modeled-but-undelivered) message cannot exist. The residue is
 * convention: `agentState` is shallow-readonly (nested SDK payloads are
 * immutable by convention — agent-state.ts), and the deliver and sink
 * callbacks carry the behavioral contracts documented on them.
 *
 * Anomaly reporting lives here, not in the fold: every anomaly — one a
 * fold detected (`state.anomaly`) or one the tracker emitted — is written
 * as a diagnostic bundle, logged at error and reported as a
 * `trackerAnomaly` event naming the bundle; clients react to that event.
 *
 * Events emitted while no subscriber is connected are observable only through
 * their effects (agent state, agent.json, session JSONL).
 */
export class EventHub {
  private state: AgentState;
  private queueModel: QueueModel.QueueModelState =
    QueueModel.INITIAL_QUEUE_MODEL_STATE;
  private readonly deliver: (message: SDKUserMessage) => void;
  private readonly tracker: () => SessionTracker | undefined;
  private readonly log: (message: string) => void;
  private readonly anomalies: AnomalyRecorder;
  private readonly sinks = new Set<(event: AgentEvent) => void>();
  private readonly waiters = new Set<SettleWaiter>();
  /** The bundle written for each class of unknown frame (`type/subtype`),
   *  for this process's lifetime. */
  private readonly unknownFrameBundlePaths = new Map<string, string>();

  constructor(options: EventHubOptions) {
    this.deliver = options.deliver;
    this.tracker = options.tracker;
    this.log = options.log;
    this.anomalies = options.anomalies;
    const seed = options.seed;
    if (seed.activity !== "idle" || seed.queuedMessages.length > 0) {
      throw new Error(
        "EventHub seed must be quiescent (idle, empty queues): the fresh queue model would disagree with it",
      );
    }
    this.state = seed;
    if (seed.querySessionId !== undefined) {
      // The query session is announced before anything can be observed on
      // it: the daemon chose the id (Options.sessionId / resume), so it
      // is known from the start.
      this.applyEvent({
        kind: "querySessionChanged",
        sessionId: seed.querySessionId,
      });
    }
  }

  get agentState(): AgentState {
    return this.state;
  }

  /**
   * Attach a subscriber sink; returns the unsubscribe function. Sinks receive
   * every event, post-fold, in order. Sinks must not throw
   * (the only production sink is protocol-server's guarded connection.write) — a
   * throwing sink would starve later sinks after the state has already
   * folded. Sinks must not call back into the hub either: a reentrant
   * delivery would interleave between an sdkFrame and the dequeues it
   * implies.
   */
  subscribe(sink: (event: AgentEvent) => void): () => void {
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  /**
   * Events with no queue-model involvement, session entries included.
   * Anything else must go through deliverUserMessage/observeSdkFrame.
   * The hub stamps the event's own uuid — its merge node — where the
   * payload has none (protocol.ts, `eventNodeId`).
   */
  emit(
    event: Unstamped<
      Extract<
        AgentEvent,
        {
          kind:
            | "interruptSent"
            | "compactSent"
            | "controlApplied"
            | "shutdown"
            | "sessionEntry"
            | "contextChanged"
            | "sessionFileChanged"
            | "scanComplete"
            | "sessionAppended"
            | "permissionRequested"
            | "permissionResolved"
            | "trackerAnomaly";
        }
      >
    >,
  ): void {
    switch (event.kind) {
      case "sessionEntry":
        this.applyEvent(
          event.entry.uuid === undefined
            ? { ...event, nodeId: newNodeId() }
            : event,
        );
        return;
      case "sessionFileChanged":
      case "sessionAppended":
        this.applyEvent(event);
        return;
      case "interruptSent":
      case "compactSent":
      case "controlApplied":
      case "shutdown":
      case "contextChanged":
      case "scanComplete":
      case "permissionRequested":
      case "permissionResolved":
        this.applyEvent({ ...event, nodeId: newNodeId() });
        return;
      case "trackerAnomaly":
        this.reportAnomaly(
          event.stream,
          labeledAnomaly(event.anomaly),
          this.state,
        );
    }
  }

  /** Writes the bundle and announces the anomaly (`announceAnomaly`).
   *  `foldInput` is the state the anomalous fold started from, so
   *  the bundle reproduces the failure; a tracker-detected anomaly has no
   *  failing fold, and its callers pass the current state. */
  private reportAnomaly(
    stream: MergeStream,
    anomaly: TrackerAnomaly,
    foldInput: AgentState,
  ): void {
    const bundlePath = this.anomalies.write(anomaly, foldInput, this.state);
    this.announceAnomaly(stream, anomaly, bundlePath);
  }

  /** Logs the anomaly and applies its stamped `trackerAnomaly` event,
   *  which names `bundlePath`. */
  private announceAnomaly(
    stream: MergeStream,
    anomaly: TrackerAnomaly,
    bundlePath: string,
  ): void {
    this.log(
      `error: tracker anomaly ${anomaly.detail} (bundle: ${bundlePath})`,
    );
    this.applyEvent({
      kind: "trackerAnomaly",
      nodeId: newNodeId(),
      stream,
      anomaly,
      bundlePath,
    });
  }

  /**
   * Stamp a user message with its uuid, deliver it to the SDK (via the
   * deliver callback) and advance the queue model, emitting the
   * queued/dequeued events — one atomic step, so the model/queue lockstep
   * is owned here, not by calling convention. Returns the stamped uuid —
   * the message's id everywhere: the receipt that lets the submitter
   * recognize its own dequeue on the event stream, and the uuid the CLI
   * files the message under.
   */
  deliverUserMessage(message: SDKUserMessage): EntryId {
    const stamped: SDKUserMessage = { ...message, uuid: newEntryId() };
    this.deliver(stamped);
    const transition = QueueModel.acceptUserMessage(
      this.queueModel,
      stamped,
      isIdle(this.state),
      newNodeId(),
    );
    this.applyTransition(transition);
    return transition.entryId;
  }

  /** Passes on a frame `knownSdkFrame` rejected as an `unknownSdkFrame`
   *  event, then reports it as an `unknown-frame` anomaly on the query
   *  stream. Every occurrence is reported; a class's repeats name its
   *  first bundle, so a frequent frame is loud in clients without filling
   *  the disk. */
  observeUnknownSdkFrame(frame: unknown): void {
    // The frame's own uuid when it has one, as for an `sdkFrame`: an
    // entry the file may hold under that uuid then meets this node.
    const frameUuid = stringField(frame, "uuid");
    const frameEntryId =
      frameUuid === undefined ? undefined : parseEntryId(frameUuid);
    this.applyEvent({
      kind: "unknownSdkFrame",
      nodeId: frameEntryId ?? newNodeId(),
      frame,
    });
    const anomaly = labeledAnomaly(unknownFrameAnomaly(frame));
    const frameClass = unknownFrameClass(frame);
    let bundlePath = this.unknownFrameBundlePaths.get(frameClass);
    if (bundlePath === undefined) {
      bundlePath = this.anomalies.write(anomaly, this.state, this.state);
      this.unknownFrameBundlePaths.set(frameClass, bundlePath);
    }
    this.announceAnomaly("query", anomaly, bundlePath);
  }

  /** Dedup first (merge model, Query-stream duplicates): a repeat of a
   *  uuid the tracked file's index holds and the merge has resolved is
   *  dropped — silently for a shared class, as a `classification`
   *  anomaly for a session-only one (the table said the query stream
   *  would not carry it). Otherwise announce a new query session when the
   *  message names one, then emit the sdkFrame event and the dequeue
   *  the queue model implies, if any. */
  observeSdkFrame(frame: SdkFrame): void {
    const sessionId = asSessionId(frame.session_id!);
    if (frame.uuid !== undefined) {
      const entryId = asEntryId(frame.uuid);
      const indexed =
        sessionId === this.state.fileSessionId
          ? this.tracker()?.index.get(entryId)
          : undefined;
      if (
        indexed !== undefined &&
        !Object.hasOwn(
          this.state.sessions[sessionId]?.merge.nodes ?? {},
          entryId,
        )
      ) {
        if (indexed.twinExpectation === "none") {
          this.reportAnomaly(
            "query",
            labeledAnomaly({
              kind: "classification",
              detail: `${frame.type} ${entryId} on query: classified session-only, but the query stream carried it`,
            }),
            this.state,
          );
        }
        return;
      }
    }
    if (sessionId !== this.state.querySessionId) {
      this.applyEvent({ kind: "querySessionChanged", sessionId });
    }
    const transition = QueueModel.observeSdkFrame(this.queueModel, frame);
    const sdkEvent: AgentEvent =
      frame.uuid === undefined
        ? { kind: "sdkFrame", frame, nodeId: newNodeId() }
        : { kind: "sdkFrame", frame };
    // A steer's dequeue precedes its trigger: the file places the
    // queued_command attachment before the assistant frame that steered it,
    // and the stream keeps that order. A turn/append dequeue follows its
    // result.
    if (
      transition.events.some(
        (event) =>
          event.kind === "userMessageDequeued" && event.delivery === "steer",
      )
    ) {
      this.applyTransition(transition);
      this.applyEvent(sdkEvent);
    } else {
      this.applyEvent(sdkEvent);
      this.applyTransition(transition);
    }
  }

  /** Resolves when settled(agentState) — immediately if already; rejects
   *  after SETTLE_TIMEOUT_MS naming the query file's pending("query"). */
  whenSettled(): Promise<void> {
    return this.awaitState(settled, (state) =>
      state.querySessionId === undefined
        ? "no query file"
        : `query file ${state.querySessionId}: ${describeSession(state.sessions[state.querySessionId])}`,
    );
  }

  /** Resolves when `sessionSettled(sessions[sessionId], sessionId)` (the
   *  switch's wait on the old file); same bound as whenSettled. */
  whenFileSettled(sessionId: SessionId): Promise<void> {
    return this.awaitState(
      (state) => {
        const session = state.sessions[sessionId];
        return session !== undefined && sessionSettled(session, sessionId);
      },
      (state) =>
        `file ${sessionId}: ${describeSession(state.sessions[sessionId])}`,
    );
  }

  private awaitState(
    condition: (state: AgentState) => boolean,
    describe: (state: AgentState) => string,
  ): Promise<void> {
    if (condition(this.state)) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter: SettleWaiter = {
        condition,
        describe,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(
            new Error(
              `not settled after ${SETTLE_TIMEOUT_MS} ms; ${describe(this.state)}`,
            ),
          );
        }, SETTLE_TIMEOUT_MS).unref(),
      };
      this.waiters.add(waiter);
    });
  }

  private applyTransition(transition: QueueModel.QueueTransition): void {
    this.queueModel = transition.state;
    for (const event of transition.events) {
      this.applyEvent(event);
    }
  }

  // Per-event ordering: fold state, write sinks, settle waiters — a
  // synchronous sink sees post-event state — then report an anomaly the
  // fold detected as the next event (its own fold detects nothing, so the
  // nesting ends there). Sinks fold the same event and compute the same
  // anomaly (spec, Anomalies), but only the report names the bundle.
  private applyEvent(event: AgentEvent): void {
    const foldInput = this.state;
    this.state = nextAgentState(foldInput, event);
    this.anomalies.record(event);
    for (const sink of this.sinks) {
      sink(event);
    }
    for (const waiter of this.waiters) {
      if (waiter.condition(this.state)) {
        clearTimeout(waiter.timer);
        this.waiters.delete(waiter);
        waiter.resolve();
      }
    }
    if (this.state.anomaly !== undefined) {
      this.reportAnomaly("query", this.state.anomaly, foldInput);
    }
  }
}
