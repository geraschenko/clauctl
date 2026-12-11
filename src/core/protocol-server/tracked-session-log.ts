/**
 * The daemon's follow of the session log across files (docs/specs/
 * session-tracker.md, "Tracked log"): owns the current SessionLogFollower +
 * SessionTracker pair, the startup scan, and the switch worker that
 * replaces both when the query moves to another file or the
 * follower fails (same-file rescan). Not on the data path itself — it
 * connects follower → tracker.push → hub.emit.
 */

import {
  newNodeId,
  sessionStartNodeId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import { existsSync } from "node:fs";
import { awaitFileExists } from "line-follower";
import { SessionLogFollower } from "../session/entry-stream.ts";
import { malformedLineMessage, type SessionEntry } from "../session/file.ts";
import { pendingIds } from "../stream-merge.ts";
import type { OnInvalid } from "../tree/build-tree.ts";
import type { EventHub } from "./event-hub.ts";
import type { RwGate } from "./rw-gate.ts";
import { SessionTracker } from "./session-tracker.ts";

/** Bound on waiting for an announced session's file to appear. */
const SESSION_FILE_TIMEOUT_MS = 10_000;

/** Quiet window on the old file before a switch to the query's file. */
const SESSION_FILE_QUIET_MS = 500;

/** Where the follower stands on the chain the CLI writes from a compact
 *  boundary to its anchor. */
interface AnchorChainStep {
  /** The last entry on the chain while a boundary awaits its anchor: the
   *  boundary, or an entry written after it. */
  tip: EntryId | undefined;
  /** Detail of the `awaiting-anchor` anomaly this entry raises. */
  anomalyDetail: string | undefined;
}

/** The step `entry` makes from `tip`, where `awaitingAnchors` are the
 *  boundaries awaiting once it is pushed. A CLI-written log has at most
 *  one boundary awaiting its anchor, and each entry from that boundary
 *  through the anchor parents on the entry before it: an auto-compaction
 *  writes attachments in between, a manual one nothing
 *  (tests/sdk/auto-compact.test.ts, which also runs this over the files
 *  the CLI wrote). An entry without a uuid is on no chain and leaves the
 *  tip alone; an entry off the chain raises the anomaly. */
export function anchorChainStep(
  tip: EntryId | undefined,
  entry: SessionEntry,
  awaitingAnchors: readonly EntryId[],
): AnchorChainStep {
  if (entry.uuid === undefined) {
    return { tip, anomalyDetail: undefined };
  }
  const [boundary, ...otherBoundaries] = awaitingAnchors;
  if (otherBoundaries.length > 0) {
    return {
      tip: entry.uuid,
      anomalyDetail: `boundaries awaiting anchors: [${awaitingAnchors.join(", ")}]`,
    };
  }
  const tipAfterChained = boundary === undefined ? undefined : entry.uuid;
  if (tip === undefined || entry.parentUuid === tip) {
    return { tip: tipAfterChained, anomalyDetail: undefined };
  }
  return {
    tip: boundary === undefined ? undefined : tip,
    anomalyDetail:
      boundary === undefined
        ? `anchor ${entry.uuid} parents on ${entry.parentUuid}, not on the entry before it (${tip})`
        : `boundary ${boundary} awaits its anchor, and entry ${entry.uuid} parents on ${entry.parentUuid}, not on the entry before it (${tip})`,
  };
}

export interface TrackedSessionLogDeps {
  eventHub: EventHub;
  /** The request gate; the switch's gated part takes it exclusively. */
  gate: RwGate;
  sessionFilePath(sessionId: SessionId): string;
  onInvalid: OnInvalid;
  log(message: string): void;
}

export class TrackedSessionLog {
  private readonly deps: TrackedSessionLogDeps;
  private follower: SessionLogFollower | undefined;
  private current: SessionTracker | undefined;
  /** A switch worker is running; at most one. A flag rather than the
   *  worker's promise: the worker may finish inside its first synchronous
   *  segment, before any promise for it could be stored. */
  private workerRunning = false;
  /** The tracked file's follower failed: the next switch is a same-file
   *  rescan, entered without the settle and quiet waits. */
  private rescanNeeded = false;
  private unsubscribe: (() => void) | undefined;
  private closed = false;

  constructor(deps: TrackedSessionLogDeps) {
    this.deps = deps;
  }

  /** When the seed file exists (a resume; a fresh spawn's file appears
   *  with its first turn): emit `sessionFileChanged {sessionId: seed}`,
   *  build the follower + tracker on it, scan, `scanComplete` (Data flow
   *  1). Then start the switch worker, which runs whenever a fold leaves
   *  a switch called for (`switchTarget`). */
  start(seedSessionId: SessionId): void {
    const path = this.deps.sessionFilePath(seedSessionId);
    if (existsSync(path)) {
      this.open(seedSessionId, path);
    }
    this.unsubscribe = this.deps.eventHub.subscribe(() => this.ensureWorker());
  }

  /** The tracked file's tracker; replaced at a switch (so handlers read it
   *  after acquiring the gate); undefined before the first file. */
  get tracker(): SessionTracker | undefined {
    return this.current;
  }

  /** The follower's drain (set-context, shutdown). */
  drain(): void {
    this.follower?.drain();
  }

  close(): void {
    this.closed = true;
    this.unsubscribe?.();
    this.follower?.close();
  }

  private ensureWorker(): void {
    if (!this.workerRunning && !this.closed) {
      void this.runWorker();
    }
  }

  /** The switch called for: a rescan of the tracked file after a follower
   *  failure, else the query session's file once the query has activity
   *  on it and it is not the tracked one. Activity, not the announcement:
   *  `querySessionId` is announced ahead of the first message (hub
   *  construction, `Options.sessionId`) and the CLI creates the file only
   *  with the first turn, so a switch at the announcement would time out
   *  awaiting a file nobody is about to write. Activity is legible in the
   *  merge: until `sessionFileChanged` resolves the start node, every
   *  query node behind it pends. */
  private switchTarget():
    { sessionId: SessionId; rescan: boolean } | undefined {
    const state = this.deps.eventHub.agentState;
    if (this.rescanNeeded && state.fileSessionId !== undefined) {
      return { sessionId: state.fileSessionId, rescan: true };
    }
    const querySessionId = state.querySessionId;
    if (
      querySessionId === undefined ||
      querySessionId === state.fileSessionId
    ) {
      return undefined;
    }
    const querySession = state.sessions[querySessionId];
    const active =
      querySession !== undefined &&
      pendingIds(querySession.merge, "query").some(
        (id) => id !== sessionStartNodeId(querySessionId),
      );
    return active ? { sessionId: querySessionId, rescan: false } : undefined;
  }

  // The flag is cleared in the same synchronous segment as the last target
  // check, so a message folded meanwhile always finds either a running
  // worker that will re-check or no worker and starts one.
  private async runWorker(): Promise<void> {
    this.workerRunning = true;
    try {
      while (true) {
        const target = this.switchTarget();
        if (target === undefined || this.closed) {
          return;
        }
        const path = this.deps.sessionFilePath(target.sessionId);
        if (!target.rescan && this.follower !== undefined) {
          await Promise.race([
            this.settleAndQuiet(this.follower),
            this.follower.whenFailed(),
          ]);
          if (this.rescanNeeded) {
            continue;
          }
        }
        if (!existsSync(path)) {
          const timeout = AbortSignal.timeout(SESSION_FILE_TIMEOUT_MS);
          await awaitFileExists(path, timeout).catch((error: unknown) => {
            throw timeout.aborted
              ? new Error(
                  `session file ${path} did not appear within ${SESSION_FILE_TIMEOUT_MS} ms`,
                  { cause: error },
                )
              : error;
          });
        }
        const release = await this.deps.gate.awaitExclusive();
        try {
          if (this.closed) {
            return;
          }
          this.open(target.sessionId, path);
        } finally {
          release();
        }
      }
    } catch (error) {
      this.deps.log(`session log switch failed: ${String(error)}`);
    } finally {
      this.workerRunning = false;
    }
  }

  private async settleAndQuiet(follower: SessionLogFollower): Promise<void> {
    const fileSessionId = this.deps.eventHub.agentState.fileSessionId;
    if (fileSessionId !== undefined) {
      await this.deps.eventHub
        .whenFileSettled(fileSessionId)
        .catch((error: Error) =>
          this.deps.log(
            `switching away from ${fileSessionId} unsettled: ${error.message}`,
          ),
        );
    }
    await follower.whenQuiet(SESSION_FILE_QUIET_MS);
  }

  /** The gated part of a switch: replace the pair, announce the file, scan
   *  it. A scan that cannot start leaves the file announced but
   *  unfollowed and flags a rescan for the next worker run. Why a rescan's
   *  announcement carries its own uuid and a first announcement none:
   *  protocol.ts, `sessionFileChanged.uuid`. */
  private open(sessionId: SessionId, path: string): void {
    this.follower?.close();
    const tracker = new SessionTracker(path, this.deps.onInvalid);
    this.current = tracker;
    const rescan = this.rescanNeeded;
    this.rescanNeeded = false;
    this.deps.eventHub.emit(
      rescan
        ? { kind: "sessionFileChanged", sessionId, nodeId: newNodeId() }
        : { kind: "sessionFileChanged", sessionId },
    );
    let anchorChainTip: EntryId | undefined;
    const follower = new SessionLogFollower(
      path,
      (parsed) => {
        const events = tracker.push(parsed);
        for (const event of events) {
          this.deps.eventHub.emit(event);
        }
        const pushed = events.find((event) => event.kind === "sessionEntry");
        if (pushed === undefined) {
          return;
        }
        const { tip, anomalyDetail } = anchorChainStep(
          anchorChainTip,
          pushed.entry,
          pushed.awaitingAnchors,
        );
        anchorChainTip = tip;
        if (anomalyDetail !== undefined) {
          this.deps.eventHub.emit({
            kind: "trackerAnomaly",
            stream: "session",
            anomaly: {
              kind: "awaiting-anchor",
              detail: `${path}: ${anomalyDetail}`,
            },
          });
        }
      },
      (line) =>
        this.deps.eventHub.emit({
          kind: "trackerAnomaly",
          stream: "session",
          anomaly: {
            kind: "malformed-line",
            detail: `${path}:${line.lineNumber}: bytes ${line.range.offset}+${line.range.length}: ${malformedLineMessage(line)}`,
          },
        }),
      (error) => this.onFollowerFailure(error),
    );
    this.follower = follower;
    try {
      follower.start();
    } catch (error) {
      this.rescanNeeded = true;
      throw error;
    }
    this.deps.eventHub.emit({ kind: "scanComplete" });
  }

  private onFollowerFailure(error: Error): void {
    if (this.closed) {
      return;
    }
    this.deps.eventHub.emit({
      kind: "trackerAnomaly",
      stream: "session",
      anomaly: { kind: "follower-failure", detail: error.message },
    });
    this.rescanNeeded = true;
    this.ensureWorker();
  }
}
