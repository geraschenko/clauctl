import type { UUID } from "node:crypto";
import { asEntryId, asSessionId } from "../ids.ts";
import type { SDKTaskUpdatedMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent, AgentState, TaskState } from "../protocol/index.ts";
import { isSubagentTraffic } from "./stream-classification.ts";
import { excludeResetPrompt } from "./observe-event/index.ts";
import { withObservedPermissionMode } from "./observed-permission-mode.ts";
import { withModelAndUsage } from "./frame-evidence.ts";
import { liveTasks, queryingCount } from "./selectors.ts";
import { withSession } from "./with-session.ts";
import { withTask } from "./with-permission.ts";
import { withAnomalies } from "./tracker-anomaly.ts";
import { withUnresolvedTools } from "./with-unresolved-tools.ts";

/** After the observation: the frame's evidence, then what it says
 *  about this agent's own turn (activity, settings, a reset). */
export function foldSdkFrame(
  state: AgentState,
  event: Extract<AgentEvent, { kind: "sdkFrame" }>,
): AgentState {
  const frame = event.frame;
  state = withUnresolvedTools(withModelAndUsage(state, event), frame);
  if (isSubagentTraffic(frame)) {
    // Observed for its place in the query order only: the activity and
    // settings below describe this agent's own turn.
    return state;
  }
  if (frame.type === "conversation_reset") {
    // The CLI emits this before the new conversation's init. Despite
    // its name, new_conversation_id is not the transcript session_id
    // announced by that init (tests/sdk/clear-session.test.ts, verified
    // through SDK 0.3.332); the old context's evidence
    // stays with its file. Queued future turns still belong to the
    // running process. A /clear prompt is filed under the NEXT session
    // instead, so it is excluded from this file's stream; the reset names
    // it by `user_message_uuid` (tests/sdk/clear-session.test.ts). The
    // other triggers carry no prompt uuid and exclude nothing.
    const sessionId = asSessionId(frame.session_id);
    const resetSession = state.sessions[sessionId];
    if (resetSession === undefined || frame.user_message_uuid === undefined) {
      return state;
    }
    const resetExclusion = excludeResetPrompt(
      resetSession,
      asEntryId(frame.user_message_uuid as UUID),
    );
    return withAnomalies(
      withSession(state, sessionId, resetExclusion.session),
      resetExclusion.anomalies,
    );
  }
  if (frame.type === "system" && frame.subtype === "init") {
    return withObservedPermissionMode(
      {
        ...state,
        model: frame.model,
        cwd: frame.cwd,
        claudeCodeVersion: frame.claude_code_version,
      },
      frame.permissionMode,
    );
  }
  if (
    frame.type === "system" &&
    frame.subtype === "status" &&
    frame.permissionMode !== undefined
  ) {
    // Mode changes not initiated over socket (e.g. plan-mode
    // transitions).
    return withObservedPermissionMode(state, frame.permissionMode);
  }
  if (frame.type === "system" && frame.subtype === "task_started") {
    // Ambient tasks (watchers, housekeeping) are not activity: never live.
    if (frame.ambient === true) return state;
    // SendMessage resumes a task under the same id; it keeps its first
    // spawning call, its asks and its unresolved tool uses.
    const knownTask = state.tasks.find((task) => task.taskId === frame.task_id);
    const toolUseId =
      knownTask === undefined ? frame.tool_use_id : knownTask.toolUseId;
    return withTask(state, {
      taskId: frame.task_id,
      ...(toolUseId !== undefined && { toolUseId }),
      description: frame.description,
      ...(frame.task_type !== undefined && { taskType: frame.task_type }),
      ...(frame.subagent_type !== undefined && {
        subagentType: frame.subagent_type,
      }),
      background: frame.is_backgrounded === true,
      status: "running",
      pendingPermissions: knownTask?.pendingPermissions ?? [],
      unresolvedToolUses: knownTask?.unresolvedToolUses ?? [],
    });
  }
  if (frame.type === "system" && frame.subtype === "task_updated") {
    const task = state.tasks.find((task) => task.taskId === frame.task_id);
    if (task === undefined) return state;
    const { status, description, is_backgrounded } = frame.patch;
    const patchedTask = {
      ...task,
      ...(description !== undefined && { description }),
      ...(is_backgrounded !== undefined && { background: is_backgrounded }),
    };
    return withTask(
      state,
      status === undefined ? patchedTask : withTaskStatus(patchedTask, status),
    );
  }
  if (frame.type === "system" && frame.subtype === "task_notification") {
    // Final for a task that ended without a terminal `task_updated`.
    const liveTask = liveTasks(state).find(
      (task) => task.taskId === frame.task_id,
    );
    if (liveTask === undefined) return state;
    return withTask(
      state,
      withTaskStatus(
        liveTask,
        frame.status === "stopped" ? "killed" : frame.status,
      ),
    );
  }
  if (frame.type === "assistant") {
    // Top-level assistant output confirms the turn started. Compacting is
    // exited by the subsequent `result`, not by assistant output or the
    // compact-boundary message (which arrives when compaction *finishes*).
    if (state.activity !== "compacting") {
      return { ...state, activity: "working" };
    }
  }
  if (frame.type === "result") {
    // The about-to-run bucket (if any) is still in queuedMessages — its
    // dequeue event follows this result — so pending-vs-idle is decided
    // here.
    // The main agent's turn cannot end with its own tool uses open, so any
    // left are stale (their `tool_result` never came).
    return {
      ...state,
      unresolvedToolUses: [],
      activity: queryingCount(state) > 0 ? "pending" : "idle",
    };
  }
  return state;
}

/** An ended task keeps its metadata (SendMessage can resume it); its asks
 *  and tool uses can no longer be answered. */
function withTaskStatus(
  task: TaskState,
  status: NonNullable<SDKTaskUpdatedMessage["patch"]["status"]>,
): TaskState {
  return status === "completed" || status === "failed" || status === "killed"
    ? { ...task, status, pendingPermissions: [], unresolvedToolUses: [] }
    : { ...task, status };
}
