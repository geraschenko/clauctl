// Pure projections of a HookRun (README.md, "Reading a HookRunTimelines")
// that the hook-events tests compare with
// literals. Every line is normalized: the hook command and the run's
// scratch paths become `<hook-command>`, `<cwd>`, `<config>`,
// `<hook-log>` and `<project-key>`, a uuid becomes `<uuid>`, a subagent
// id `<agent-id>`, a subagent's `duration_ms` and a hook entry's
// `durationMs` `<ms>`, and text
// holding a newline (or empty) is JSON-quoted.

import type { SdkFrame } from "../../../src/core/protocol/index.ts";
import {
  projectKey,
  type SessionEntry,
} from "../../../src/core/session/file.ts";
import { CALL_HOOK_EVENTS } from "../../../src/core/session/hook-output.ts";
import type { CapturedRequest } from "../answering-shim.ts";
import { diffArrays } from "diff";
import type { HookRun, PromptOutcome, RunPaths } from "./run.ts";

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** A subagent's id, which the Agent call's result names. */
const AGENT_ID_PATTERN = /\ba[0-9a-f]{16}\b/g;
/** hook.ts's answer tags. */
const HOOK_TAG = /\b(CTX|OUT|SYS|ERR2|ERR1)-[A-Za-z]+/;

function normalizeTimelineText(text: string, paths: RunPaths): string {
  return text
    .replaceAll(paths.hookCommand, "<hook-command>")
    .replaceAll(paths.hookLog, "<hook-log>")
    .replaceAll(paths.configDir, "<config>")
    .replaceAll(projectKey(paths.cwd), "<project-key>")
    .replaceAll(paths.cwd, "<cwd>")
    .replace(UUID_PATTERN, "<uuid>")
    .replace(AGENT_ID_PATTERN, "<agent-id>")
    .replace(/duration_ms: \d+/g, "duration_ms: <ms>");
}

/** `text` as one line field: whole, JSON-quoted when it holds a newline or
 *  is empty, so the line stays one line and the field stays visible. */
function field(text: string, paths: RunPaths): string {
  const normalized = normalizeTimelineText(text, paths);
  return normalized === "" || normalized.includes("\n")
    ? JSON.stringify(normalized)
    : normalized;
}

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

function blocksOf(content: unknown): ContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as ContentBlock[]) : [];
}

function textOf(content: unknown): string {
  return blocksOf(content)
    .flatMap((block) => (block.type === "text" ? [block.text ?? ""] : []))
    .join("\n");
}

/** Fields the line shows outside its payload. */
const OMITTED_ATTACHMENT_FIELDS = new Set([
  "type",
  "hookName",
  "hookEvent",
  "toolUseID",
]);

/** A payload field's value with run-dependent numbers normalized; a
 *  `durationMs` that isn't a number stays as is, so its shape shows. */
function payloadValue(key: string, value: unknown): unknown {
  return key === "durationMs" && typeof value === "number" ? "<ms>" : value;
}

/** ` ANOMALY: …` when the hook entry breaks CALL_HOOK_EVENTS' split: its
 *  event's outputs always name an earlier call, every other event's never
 *  name a call. */
function callAnomaly(
  hookEvent: unknown,
  toolUseId: unknown,
  earlierToolUseIds: ReadonlySet<unknown>,
): string {
  const callHookEvents: ReadonlySet<unknown> = CALL_HOOK_EVENTS;
  const isCallEvent = callHookEvents.has(hookEvent);
  const namesCall = earlierToolUseIds.has(toolUseId);
  if (isCallEvent && !namesCall) return " ANOMALY: names no call";
  if (!isCallEvent && namesCall) return " ANOMALY: names a call";
  return "";
}

function entryLines(
  entry: SessionEntry,
  earlierToolUseIds: ReadonlySet<string>,
  paths: RunPaths,
): string[] {
  const message = entry["message"] as { content?: unknown } | undefined;
  switch (entry.type) {
    case "user":
      return blocksOf(message?.content).flatMap((block) => {
        switch (block.type) {
          case "text":
            return [`user ${field(block.text ?? "", paths)}`];
          case "tool_result":
            return [
              `tool_result ${block.tool_use_id} ${block.is_error === true ? "error" : "ok"} ${field(textOf(block.content), paths)}`,
            ];
          default:
            return [];
        }
      });
    case "assistant":
      return blocksOf(message?.content).flatMap((block) => {
        switch (block.type) {
          case "text":
            return [`assistant text ${field(block.text ?? "", paths)}`];
          case "tool_use":
            return [`assistant tool_use ${block.id} ${block.name}`];
          default:
            return [];
        }
      });
    case "system":
      return entry.subtype === "compact_boundary" ? ["compact_boundary"] : [];
    case "attachment": {
      const attachment = entry["attachment"] as Record<string, unknown>;
      const type = String(attachment["type"]);
      if (!type.startsWith("hook_")) return [];
      const payload = Object.fromEntries(
        Object.entries(attachment)
          .filter(([key]) => !OMITTED_ATTACHMENT_FIELDS.has(key))
          .map(([key, value]) => [key, payloadValue(key, value)]),
      );
      return [
        [
          type,
          attachment["hookName"],
          attachment["hookEvent"],
          attachment["toolUseID"],
          JSON.stringify(payload),
        ]
          .map((part) => normalizeTimelineText(String(part), paths))
          .join(" ") +
          callAnomaly(
            attachment["hookEvent"],
            attachment["toolUseID"],
            earlierToolUseIds,
          ),
      ];
    }
    case undefined:
    default:
      return [];
  }
}

/** The ids of the entry's tool_use blocks. */
function entryToolUseIds(entry: SessionEntry): string[] {
  const message = entry["message"] as { content?: unknown } | undefined;
  return entry.type === "assistant"
    ? blocksOf(message?.content).flatMap((block) =>
        block.type === "tool_use" && block.id !== undefined ? [block.id] : [],
      )
    : [];
}

/** A session file's messages and hook_* attachments, in order; a hook
 *  entry is marked ANOMALY when it breaks CALL_HOOK_EVENTS' split, its
 *  call looked up among the tool_use blocks before it. */
function transcriptTimeline(
  entries: readonly SessionEntry[],
  paths: RunPaths,
): string[] {
  const earlierToolUseIds = new Set<string>();
  return entries.flatMap((entry) => {
    const lines = entryLines(entry, earlierToolUseIds, paths);
    for (const id of entryToolUseIds(entry)) {
      earlierToolUseIds.add(id);
    }
    return lines;
  });
}

/** Where hook text sits in a request. */
type Carrier = "system" | "system-block" | "reminder" | "user" | "tool_result";

function taggedLines(
  carrier: Carrier,
  text: string,
  paths: RunPaths,
): string[] {
  return text
    .split("\n")
    .filter((line) => HOOK_TAG.test(line))
    .map((line) => `${carrier} ${normalizeTimelineText(line, paths)}`);
}

function messageLines(
  message: { role: string; content: unknown },
  paths: RunPaths,
): string[] {
  return blocksOf(message.content).flatMap((block) => {
    switch (message.role) {
      case "system":
        return taggedLines("system-block", textOf([block]), paths);
      case "user":
        if (block.type === "tool_result") {
          return taggedLines("tool_result", textOf(block.content), paths);
        }
        return taggedLines(
          (block.text ?? "").trimStart().startsWith("<system-reminder>")
            ? "reminder"
            : "user",
          textOf([block]),
          paths,
        );
      default:
        return [];
    }
  });
}

/** The lines of `request` that carry hook output, with their carrier. */
function agentVisibleHookText(
  request: CapturedRequest,
  paths: RunPaths,
): string[] {
  const body = request.body as {
    system?: unknown;
    messages?: readonly { role: string; content: unknown }[];
  };
  return [
    ...taggedLines("system", textOf(body.system), paths),
    ...(body.messages ?? []).flatMap((message) => messageLines(message, paths)),
  ];
}

type SDKSystemFrame = Extract<SdkFrame, { type: "system" }>;

/** Hook runs started and not yet answered, by `hook_id`. */
type StartedHooks = Map<string, { event: string; name: string }>;

function systemFrameLines(
  frame: SDKSystemFrame,
  started: StartedHooks,
  paths: RunPaths,
): string[] {
  const pathField = (text: string): string => field(text, paths);
  switch (frame.subtype) {
    case "hook_started": {
      const earlier = started.get(frame.hook_id);
      started.set(frame.hook_id, {
        event: frame.hook_event,
        name: frame.hook_name,
      });
      return earlier === undefined
        ? []
        : [`hook ${earlier.event} ${earlier.name} restarted`];
    }
    case "hook_progress":
      return [
        `hook_progress ${frame.hook_event} ${pathField(frame.stdout)} ${pathField(frame.stderr)} ${pathField(frame.output)}`,
      ];
    case "hook_response": {
      const start = started.get(frame.hook_id);
      started.delete(frame.hook_id);
      const responseRun = `${frame.hook_event} ${frame.hook_name}`;
      const startRun =
        start === undefined ? undefined : `${start.event} ${start.name}`;
      const run =
        startRun === undefined
          ? `${responseRun} unstarted`
          : startRun === responseRun
            ? startRun
            : `${startRun} answered-as ${responseRun}`;
      return [
        `hook ${run} ${frame.outcome} ${frame.exit_code} ${pathField(frame.stdout)} ${pathField(frame.stderr)} ${pathField(frame.output)}`,
      ];
    }
    case "informational":
      return [`informational ${frame.level} ${pathField(frame.content)}`];
    case "permission_denied":
      return [`permission_denied ${frame.tool_name} ${frame.tool_use_id}`];
    case "init":
    case "compact_boundary":
    case "status":
    case "api_retry":
    case "control_request_progress":
    case "model_refusal_fallback":
    case "model_refusal_no_fallback":
    case "local_command_output":
    case "plugin_install":
    case "task_notification":
    case "task_started":
    case "task_updated":
    case "task_progress":
    case "background_tasks_changed":
    case "thinking_tokens":
    case "ui_invalidate":
    case "permission_check_status":
    case "model_fallback":
    case "per_turn_effort_changed":
    case "dev_intent":
    case "vcs_state_changed":
    case "code_change_published":
    case "session_title_changed":
    case "ui_log":
    case "ui_toast":
    case "ui_status":
    case "ui_placed":
    case "ui_panes":
    case "ui_scroll":
    case "ui_focus":
    case "session_metadata":
    case "feedback_draft_queued":
    case "session_state_changed":
    case "worker_shutting_down":
    case "commands_changed":
    case "notification":
    case "files_persisted":
    case "memory_recall":
    case "elicitation_complete":
    case "mirror_error":
    case "session_writes_lost":
      return [];
  }
}

function frameLines(
  frame: SdkFrame,
  started: StartedHooks,
  paths: RunPaths,
): string[] {
  const pathField = (text: string): string => field(text, paths);
  switch (frame.type) {
    case "system":
      return systemFrameLines(frame, started, paths);
    case "user": {
      const text = textOf(frame.message.content);
      return HOOK_TAG.test(text) ? [`user ${pathField(text)}`] : [];
    }
    case "result":
      return frame.subtype === "success"
        ? [`result success ${frame.is_error} ${pathField(frame.result)}`]
        : [
            `result ${frame.subtype} ${frame.is_error} ${normalizeTimelineText(JSON.stringify(frame.errors), paths)}`,
          ];
    case "assistant":
    case "stream_event":
    case "tool_progress":
    case "command_lifecycle":
    case "auth_status":
    case "tool_use_summary":
    case "rate_limit_event":
    case "prompt_suggestion":
    case "conversation_reset":
      return [];
  }
}

/** The frames that carry hook output or end a turn, in order, with one
 *  line per hook run (its start and response merged by `hook_id`). */
function frameTimeline(frames: readonly SdkFrame[], paths: RunPaths): string[] {
  const started: StartedHooks = new Map();
  const lines = frames.flatMap((frame) => frameLines(frame, started, paths));
  const unfinished = [...started.values()].map(
    ({ event, name }) => `hook ${event} ${name} unfinished`,
  );
  return [...lines, ...unfinished];
}

/** Everything a hook-events test pins about a run, normalized. */
export interface HookRunTimelines {
  promptOutcomes: readonly PromptOutcome[];
  queryError: string | undefined;
  /** The events hook.ts was called on, distinct and sorted: which events
   *  fired, independent of the order of concurrent hooks. */
  calledEvents: string[];
  transcript: string[];
  /** One timeline per subagent, in the order they started. */
  subagentTranscripts: string[][];
  /** Per request, in order, the hook lines it carries beyond any
   *  earlier request: what the agent was newly told. */
  requests: string[][];
  /** frameTimeline split into turns, each ending with its result line
   *  (the last may have none). Within a turn the other lines are sorted:
   *  concurrent hooks (parallel calls, PostModelSwitch beside the next
   *  UserPromptSubmit) stream in either order, and the lines don't say
   *  which call they belong to. The transcript pins the order. */
  frames: string[][];
}

function framesByTurn(lines: readonly string[]): string[][] {
  const turns: string[][] = [];
  let pending: string[] = [];
  for (const line of lines) {
    if (line.startsWith("result ")) {
      turns.push([...pending.sort(), line]);
      pending = [];
    } else {
      pending.push(line);
    }
  }
  return pending.length === 0 ? turns : [...turns, pending.sort()];
}

function countsOf(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/** Each request's lines beyond any earlier request: a line counts when
 *  it occurs more times than in any earlier request. */
function newLinesPerRequest(requests: readonly string[][]): string[][] {
  const maxSeen = new Map<string, number>();
  return requests.map((lines) => {
    const counts = countsOf(lines);
    const seenBefore = new Map(maxSeen);
    for (const [line, count] of counts) {
      maxSeen.set(line, Math.max(count, maxSeen.get(line) ?? 0));
    }
    const shown = new Map<string, number>();
    return lines.filter((line) => {
      const index = (shown.get(line) ?? 0) + 1;
      shown.set(line, index);
      return index > (seenBefore.get(line) ?? 0);
    });
  });
}

export function hookRunTimelines(hookRun: HookRun): HookRunTimelines {
  const { paths } = hookRun;
  return {
    promptOutcomes: hookRun.promptOutcomes.map((outcome) =>
      outcome.before?.kind === "rejected"
        ? {
            ...outcome,
            before: {
              ...outcome.before,
              error: normalizeTimelineText(outcome.before.error, paths),
            },
          }
        : outcome,
    ),
    queryError:
      hookRun.queryError === undefined
        ? undefined
        : normalizeTimelineText(hookRun.queryError, paths),
    calledEvents: [
      ...new Set(hookRun.hookCalls.map((call) => call.input.hook_event_name)),
    ].sort(),
    transcript: transcriptTimeline(hookRun.entries, paths),
    subagentTranscripts: hookRun.subagentTranscripts.map((subagent) =>
      transcriptTimeline(subagent.entries, paths),
    ),
    requests: newLinesPerRequest(
      hookRun.requests.map((request) => agentVisibleHookText(request, paths)),
    ),
    frames: framesByTurn(frameTimeline(hookRun.frames, paths)),
  };
}

/** The tool_result block for `toolUseId` in the first request that
 *  carries one, normalized. */
export function toolResultBlock(
  requests: readonly CapturedRequest[],
  toolUseId: string,
  paths: RunPaths,
): unknown {
  for (const request of requests) {
    const body = request.body as {
      messages?: readonly { role: string; content: unknown }[];
    };
    for (const message of body.messages ?? []) {
      const block = blocksOf(message.content).find(
        (candidate) =>
          candidate.type === "tool_result" &&
          candidate.tool_use_id === toolUseId,
      );
      if (block !== undefined) {
        return JSON.parse(normalizeTimelineText(JSON.stringify(block), paths));
      }
    }
  }
  return undefined;
}

/** A section of HookRunTimelines. */
export type TimelineSection = keyof HookRunTimelines;

/** Each list opens with its `[i]` line, so an empty list still counts. */
const indexed = (lists: readonly (readonly string[])[]): string[] =>
  lists.flatMap((lines, index) => [
    `[${index}]`,
    ...lines.map((line) => `[${index}] ${line}`),
  ]);

/** Each section of `timelines` as flat lines; a nested section's lines
 *  carry their index (`[2] …`). */
function timelineLines(
  timelines: HookRunTimelines,
): Record<TimelineSection, string[]> {
  return {
    promptOutcomes: timelines.promptOutcomes.map(
      ({ before, end }, index) =>
        `[${index}] ${end}${before?.kind === "rejected" ? ` rejected: ${before.error}` : ""}`,
    ),
    queryError:
      timelines.queryError === undefined ? [] : [timelines.queryError],
    calledEvents: timelines.calledEvents,
    transcript: timelines.transcript,
    subagentTranscripts: indexed(timelines.subagentTranscripts),
    requests: indexed(timelines.requests),
    frames: indexed(timelines.frames),
  };
}

/** The sections where a run differs from its reference, as git-style
 *  hunks; equal sections are absent. */
export type TimelinesDiff = Partial<Record<TimelineSection, string[]>>;

const CONTEXT_LINES = 1;

/** `run` against `reference`: per differing section, hunks of `"  "`
 *  context, `"- "` reference-only and `"+ "` run-only lines, each under
 *  its `@@` header. */
export function timelinesDiff(
  reference: HookRunTimelines,
  run: HookRunTimelines,
): TimelinesDiff {
  const referenceLines = timelineLines(reference);
  const runLines = timelineLines(run);
  const sections = Object.keys(referenceLines) as TimelineSection[];
  return Object.fromEntries(
    sections.flatMap((section) => {
      const hunks = diffHunks(referenceLines[section], runLines[section]);
      return hunks.length === 0 ? [] : [[section, hunks]];
    }),
  );
}

/** Hunks with git's headers (`@@ -start,length +start,length @@`, 1-based),
 *  so a hunk's position is pinned, not just its context. */
function diffHunks(reference: string[], run: string[]): string[] {
  const marked: { mark: string; line: string; at: [number, number] }[] = [];
  let referenceAt = 0;
  let runAt = 0;
  for (const change of diffArrays(reference, run)) {
    for (const line of change.value) {
      const mark = change.added ? "+" : change.removed ? "-" : " ";
      marked.push({ mark, line, at: [referenceAt, runAt] });
      if (mark !== "+") referenceAt++;
      if (mark !== "-") runAt++;
    }
  }
  const shown = marked.map((_, index) =>
    marked
      .slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1)
      .some(({ mark }) => mark !== " "),
  );
  const lines: string[] = [];
  let hunk: typeof marked = [];
  const flush = (): void => {
    if (hunk.length === 0) return;
    const [referenceStart, runStart] = (hunk[0] as (typeof marked)[number]).at;
    const referenceLength = hunk.filter(({ mark }) => mark !== "+").length;
    const runLength = hunk.filter(({ mark }) => mark !== "-").length;
    // git numbers an empty range by the line before it.
    const range = (start: number, length: number): string =>
      `${length === 0 ? start : start + 1},${length}`;
    lines.push(
      `@@ -${range(referenceStart, referenceLength)} +${range(runStart, runLength)} @@`,
      ...hunk.map(({ mark, line }) => `${mark} ${line}`),
    );
    hunk = [];
  };
  marked.forEach((entry, index) => {
    if (shown[index]) hunk.push(entry);
    else flush();
  });
  flush();
  return lines;
}
