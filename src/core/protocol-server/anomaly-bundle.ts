/**
 * Diagnostic bundles for tracker anomalies (docs/specs/session-tracker.md,
 * "Anomaly bundles"): not state — the hub delegates here, the fold knows
 * nothing of it.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AgentState,
  TrackerAnomaly,
  AgentEvent,
} from "../protocol/index.ts";
import { isSubagentTraffic } from "../agent-state/index.ts";

/** Events of both streams kept as context for a bundle. */
const ANOMALY_CONTEXT_EVENTS = 50;

interface EventSummary {
  kind: AgentEvent["kind"];
  type?: string;
  subtype?: string;
  uuid?: string;
  session_id?: string;
  /** Assistant frames and entries: the API `message.id` (a response's
   *  blocks share it). */
  apiMessageId?: string;
  /** Entries: the file's parent link. */
  parentUuid?: string;
}

/** Stream events and subagent traffic carry no node the merge relates to
 *  anything; they would only push the useful context out of the ring. */
function isContext(event: AgentEvent): boolean {
  return (
    event.kind !== "sdkFrame" ||
    (event.frame.type !== "stream_event" && !isSubagentTraffic(event.frame))
  );
}

function summarize(event: AgentEvent): EventSummary {
  switch (event.kind) {
    case "sdkFrame": {
      const message = event.frame as {
        type: string;
        subtype?: string;
        uuid?: string;
        session_id?: string;
        message?: { id?: string };
      };
      return {
        kind: event.kind,
        type: message.type,
        subtype: message.subtype,
        uuid: message.uuid,
        session_id: message.session_id,
        apiMessageId: message.message?.id,
      };
    }
    case "sessionEntry":
      return {
        kind: event.kind,
        type: event.entry.type,
        subtype: event.entry.subtype,
        uuid: event.entry.uuid,
        session_id: event.entry.sessionId as string | undefined,
        apiMessageId: (event.entry.message as { id?: string } | undefined)?.id,
        parentUuid: event.entry.parentUuid ?? undefined,
      };
    case "shutdown":
    case "userMessageQueued":
    case "userMessageDequeued":
    case "compactSent":
    case "interruptSent":
    case "controlApplied":
    case "contextChanged":
    case "querySessionChanged":
    case "sessionFileChanged":
    case "scanComplete":
    case "sessionAppended":
    case "unknownSdkFrame":
    case "trackerAnomaly":
    case "permissionRequested":
    case "permissionResolved":
      return { kind: event.kind };
  }
}

export class AnomalyRecorder {
  private readonly daemonDir: string;
  private readonly recent: EventSummary[] = [];

  constructor(daemonDir: string) {
    this.daemonDir = daemonDir;
  }

  /** Ring of the last ANOMALY_CONTEXT_EVENTS context events (no payloads;
   *  `isContext`). Called on every fold. */
  record(event: AgentEvent): void {
    if (!isContext(event)) return;
    this.recent.push(summarize(event));
    if (this.recent.length > ANOMALY_CONTEXT_EVENTS) {
      this.recent.shift();
    }
  }

  /** Writes `<daemonDir>/anomaly-<timestamp>.json` (suffixed within one
   *  millisecond): the anomaly, the merge
   *  the failing fold started from (`foldInput.sessions`), the ring, and
   *  the CLI version and tracked/query session ids of `current`; returns
   *  the path. A bundle is meant to be shared: it holds identities and
   *  metadata, never content (prompt text, tool input or output). */
  write(
    anomaly: TrackerAnomaly,
    foldInput: AgentState,
    current: AgentState,
  ): string {
    const bundle = JSON.stringify(
      {
        anomaly,
        claudeCodeVersion: current.claudeCodeVersion,
        fileSessionId: current.fileSessionId,
        querySessionId: current.querySessionId,
        sessionsBefore: foldInput.sessions,
        recentEvents: this.recent,
      },
      null,
      2,
    );
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    // Two anomalies can be written in one millisecond (one stream item
    // raising two, a test reporting back to back): the later one takes
    // the next free suffix (`-2`, `-3`, …).
    for (let suffix = 1; ; suffix++) {
      const path = join(
        this.daemonDir,
        `anomaly-${timestamp}${suffix === 1 ? "" : `-${suffix}`}.json`,
      );
      try {
        writeFileSync(path, bundle, { flag: "wx" });
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  }
}
