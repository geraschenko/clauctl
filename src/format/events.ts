/**
 * `format events`: the tail stream. Frames share formatSdkFrame;
 * the subscribe snapshot and the daemon-synthesized events render as one-line
 * annotations. A queued prompt renders as a truncated one-liner at its
 * `userMessageQueued` and in full at its `userMessageDequeued` — the full
 * text appears where it logically enters context, while the queued line
 * preserves when it arrived. A dequeue of several uuids is one merged run,
 * rendered as the one joined message claude files for it.
 */

import { asEntryId } from "../core/ids.ts";
import {
  allPendingAsks,
  anomalyReport,
  classOf,
  joinedPrompt,
  liveTasks,
} from "../core/agent-state/index.ts";
import {
  type AgentState,
  type AgentEvent,
  eventNodeId,
  type PermissionRequest,
  type PermissionResolution,
  type TwinExpectation,
  unknownFrameClass,
} from "../core/protocol/index.ts";
import { compactionMetadata } from "../core/session/file.ts";
import { DEFAULT_MESSAGE_FORMAT_OPTIONS } from "./messages.ts";
import {
  toolElementWithoutApiMessage,
  userText,
} from "../view/element/index.ts";
import { formatLines } from "./format-lines.ts";
import {
  annotation,
  formatSdkFrame,
  newFormatState,
  type FormatState,
} from "./sdk-frame.ts";
import type { MessageFormatOptions, TailRecord } from "./types.ts";

const SDK_TWIN_LABEL: Record<TwinExpectation, string> = {
  expected: "sdk twin",
  possible: "maybe sdk twin",
  none: "session-only",
};

/** `[<label> <toolUseId>: <one-line header> (task <taskId>)]`, then the
 *  call's collapsed pending body (an AskUserQuestion's questions and
 *  option labels, enough to answer it). */
function askText(
  label: string,
  request: PermissionRequest,
  taskId: string | undefined,
  options: MessageFormatOptions,
): string {
  const [header, ...body] = formatLines(
    {
      element: toolElementWithoutApiMessage(
        request.toolUseId,
        { name: request.toolName, input: request.input },
        // The request carries no cwd, so paths are only `~`-abbreviated.
        undefined,
      ),
      // Entries are formatted one-entry-per-line, so always use the
      // collapsed version.
      level: "collapsed",
      // A pending request's call has no hook outputs yet.
      hookOutputs: [],
    },
    options.width,
  );
  const suffix = taskId === undefined ? "" : ` (task ${taskId})`;
  return [`[${label} ${request.toolUseId}: ${header}${suffix}]`, ...body].join(
    "\n",
  );
}

function resolutionText(resolution: PermissionResolution): string {
  switch (resolution.behavior) {
    case "allow": {
      const updates = resolution.updatedPermissions?.length ?? 0;
      return updates === 0 ? "allow" : `allow + ${updates} permission updates`;
    }
    case "deny":
      return `deny: ${resolution.message}`;
    case "cancelled":
      return "cancelled";
  }
}

function agentStateChunk(
  agentState: AgentState,
  formatState: FormatState,
  options: MessageFormatOptions,
): string {
  const parts: string[] = [agentState.activity];
  if (agentState.model !== undefined) {
    parts.push(`model ${agentState.model}`);
  }
  if (agentState.permissionMode !== undefined) {
    parts.push(`permissions ${agentState.permissionMode}`);
  }
  if (agentState.querySessionId !== undefined) {
    parts.push(`session ${agentState.querySessionId}`);
  }
  const lines = [`[snapshot: ${parts.join(", ")}]`];
  // A snapshot record carries the authoritative queue state; anything
  // remembered from before it (a concatenated or restarted stream) is stale.
  formatState.queuedMessages.clear();
  for (const { entryId, message } of agentState.queuedMessages) {
    formatState.queuedMessages.set(entryId, message);
    lines.push(
      annotation(`queued ${entryId}: ${userText(message.message.content)}`),
    );
  }
  for (const task of liveTasks(agentState)) {
    lines.push(annotation(`task ${task.taskId}: ${task.description}`));
  }
  lines.push(...pendingAskLines(agentState, options));
  return lines.join("\n");
}

/** `[pending permission <toolUseId>: <header>]` and the call's pending
 *  body (askText); `taskId` absent for the main agent. */
export function pendingAskLine(
  request: PermissionRequest,
  taskId: string | undefined,
  options: MessageFormatOptions = DEFAULT_MESSAGE_FORMAT_OPTIONS,
): string {
  return askText("pending permission", request, taskId, options);
}

/** One `pendingAskLine` per pending ask, in `allPendingAsks` order. */
export function pendingAskLines(
  agentState: AgentState,
  options: MessageFormatOptions = DEFAULT_MESSAGE_FORMAT_OPTIONS,
): string[] {
  return allPendingAsks(agentState).map(({ request, task }) =>
    pendingAskLine(request, task?.taskId, options),
  );
}

/** `[label: type detail]` for a request-carrying event (controlApplied):
 * primitive-only payloads print their values space-joined, anything
 * structured falls back to one-line JSON. */
function requestAnnotation(label: string, request: { type: string }): string {
  const { type, ...rest } = request;
  const values = Object.values(rest).filter((value) => value !== undefined);
  if (values.length === 0) {
    return `[${label}: ${type}]`;
  }
  const detail = values.every(
    (value) =>
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean",
  )
    ? values.map(String).join(" ")
    : JSON.stringify(rest);
  return annotation(`${label}: ${type} ${detail}`);
}

/** The record's chunks; the first carries the event's merge node
 *  (`eventNodeId`) so the tail can be read against the pending lists. */
function eventChunks(
  event: AgentEvent,
  formatState: FormatState,
  options: MessageFormatOptions,
): string[] {
  const chunks = eventBodyChunks(event, formatState, options);
  return chunks.length === 0
    ? chunks
    : [`[event ${eventNodeId(event)}]\n${chunks[0]}`, ...chunks.slice(1)];
}

function eventBodyChunks(
  event: AgentEvent,
  formatState: FormatState,
  options: MessageFormatOptions,
): string[] {
  switch (event.kind) {
    case "userMessageQueued": {
      const promptEntryId = asEntryId(event.message.uuid!);
      formatState.queuedMessages.set(promptEntryId, event.message);
      return [
        annotation(
          `queued ${promptEntryId}: ${userText(event.message.message.content)}`,
        ),
      ];
    }
    case "userMessageDequeued": {
      const dequeued = `[dequeued (${event.delivery}): ${event.entryIds.join(", ")}]`;
      // Unseen uuids drop out: the annotation alone still records the dequeue.
      const prompt = joinedPrompt(
        event.entryIds.flatMap((entryId) => {
          const message = formatState.queuedMessages.get(entryId);
          formatState.queuedMessages.delete(entryId);
          return message === undefined ? [] : [message];
        }),
      );
      const rendered =
        prompt === undefined
          ? undefined
          : formatSdkFrame(prompt, formatState, options);
      // The render attaches to the annotation: one logical record.
      return rendered === undefined || rendered === ""
        ? [dequeued]
        : [`${dequeued}\n${rendered}`];
    }
    case "compactSent":
      return ["[compact sent]"];
    case "interruptSent":
      return ["[interrupt sent]"];
    case "controlApplied":
      return [requestAnnotation("control", event.request)];
    case "contextChanged": {
      const metadata = formatState.boundaryMetadata.get(event.boundary);
      const parts = [
        `boundary ${event.boundary}`,
        ...(metadata?.trigger === undefined ? [] : [metadata.trigger]),
        ...(metadata?.preTokens === undefined
          ? []
          : [`${metadata.preTokens} preTokens`]),
      ];
      return [`[context changed: ${parts.join(", ")}]`];
    }
    case "shutdown":
      return [`[agent ${event.reason}]`];
    // Identity only: a shared entry's payload prints at its sdkFrame
    // twin, and no session-only entry has a rendering yet (a steered
    // prompt prints at its userMessageDequeued; an attachment the harness
    // injects into the context is a candidate). Two uuids exceed the
    // annotation width, and nothing here is free text that needs
    // truncating.
    case "sessionEntry": {
      const entry = event.entry;
      if (entry.subtype === "compact_boundary" && entry.uuid !== undefined) {
        formatState.boundaryMetadata.set(entry.uuid, compactionMetadata(entry));
      }
      const parts = [
        `entry ${entry.uuid ?? "?"}`,
        classOf(entry),
        SDK_TWIN_LABEL[event.twinExpectation],
        `leaf ${event.leaf?.entryId ?? "none"}`,
      ];
      return [`[${parts.join(" ")}]`];
    }
    case "querySessionChanged":
      return [annotation(`query session: ${event.sessionId}`)];
    case "sessionFileChanged":
      return [annotation(`session file: ${event.sessionId}`)];
    case "scanComplete":
      return ["[scan complete]"];
    case "sessionAppended":
      return [annotation(`appended: ${event.message.uuid ?? "?"}`)];
    case "unknownSdkFrame":
      return [annotation(`unknown frame: ${unknownFrameClass(event.frame)}`)];
    case "trackerAnomaly":
      return [annotation(anomalyReport(event.anomaly, event.bundlePath))];
    // The ask's task, when any, is not on the event; the formatter keeps no
    // task map, so a task ask prints its `(task …)` suffix only in the
    // snapshot line.
    case "permissionRequested":
      return [
        askText("permission requested", event.request, undefined, options),
      ];
    case "permissionResolved":
      return [
        `[permission resolved ${event.toolUseId}: ${resolutionText(event.resolution)}]`,
      ];
    case "sdkFrame": {
      const chunk = formatSdkFrame(event.frame, formatState, options);
      return chunk === undefined || chunk === "" ? [] : [chunk];
    }
  }
}

/** Same push/end contract as MessageFormatter over TailRecord; no cursor
 *  (events carry no resumable identity), so end() is final-newline
 *  bookkeeping only. */
export class EventFormatter {
  private readonly options: MessageFormatOptions;
  private readonly formatState = newFormatState();
  private emitted = false;

  constructor(options: MessageFormatOptions) {
    this.options = options;
  }

  push(record: TailRecord): string {
    const chunks =
      "snapshot" in record
        ? [agentStateChunk(record.snapshot, this.formatState, this.options)]
        : eventChunks(record.event, this.formatState, this.options);
    let output = "";
    for (const chunk of chunks) {
      output += this.emitted ? `\n\n${chunk}` : chunk;
      this.emitted = true;
    }
    return output;
  }

  end(): string {
    return this.emitted ? "\n" : "";
  }
}
