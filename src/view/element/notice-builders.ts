/** The notices events and session entries give: what the agent reports
 *  beside the conversation. An entry's notices survive a rebuild; a notice
 *  only an event carries is drawn once, when it arrives. */

import type { AgentEvent, SdkFrame } from "../../core/protocol/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { NoticeElement } from "./element.ts";

/** One event's notices: none for bookkeeping (stream events, init,
 *  controls, queue events, shutdown) and subagent activity
 *  (`parent_tool_use_id` set). The TUI draws them when the event
 *  arrives. */
export function eventNotices(event: AgentEvent): readonly NoticeElement[] {
  switch (event.kind) {
    case "sdkFrame":
      return sdkFrameNotices(event.frame);
    case "compactSent":
      return [{ kind: "notice", notice: "compacting" }];
    case "permissionRequested":
      // AskUserQuestion's ask included: its broker ask is this event too
      // (tests/sdk/ask-user-question.test.ts). The node resolves while the
      // ask is open (tests/sdk/ask-entry-before-answer.test.ts).
      return [
        {
          kind: "notice",
          notice: "permissionRequested",
          request: event.request,
        },
      ];
    case "permissionResolved":
      // AskUserQuestion's tool result already shows the answers or the
      // decline.
      return event.toolName === "AskUserQuestion"
        ? []
        : [
            {
              kind: "notice",
              notice: "permissionResolved",
              toolUseId: event.toolUseId,
              toolName: event.toolName,
              resolution: event.resolution,
            },
          ];
    // The `unknown-frame` anomaly that follows it is its notice.
    case "unknownSdkFrame":
      return [];
    case "trackerAnomaly":
      // The daemon reports every anomaly it detects, its own fold's
      // included, so a client need not read `state.anomaly`: the report
      // names the bundle.
      return [
        {
          kind: "notice",
          notice: "trackerAnomaly",
          anomaly: event.anomaly,
          bundlePath: event.bundlePath,
        },
      ];
    case "userMessageQueued":
    case "userMessageDequeued":
    case "interruptSent":
    case "controlApplied":
    case "contextChanged":
    case "sessionEntry":
    case "querySessionChanged":
    case "sessionFileChanged":
    case "scanComplete":
    case "sessionAppended":
    case "shutdown":
      return [];
  }
}

/** An SDK frame's notices: a turn that stopped early, a conversation
 *  reset, and the `system` frames that carry text for the user. */
export function sdkFrameNotices(frame: SdkFrame): readonly NoticeElement[] {
  if ("parent_tool_use_id" in frame && frame.parent_tool_use_id != null) {
    return [];
  }
  switch (frame.type) {
    case "result":
      // An API error ends its turn with subtype `success` and `is_error`;
      // its text is the synthetic assistant entry's, which the transcript
      // shows (tests/sdk/notice-sources.test.ts). The error subtypes have
      // no entry.
      return frame.subtype === "success"
        ? []
        : [{ kind: "notice", notice: "turnFailed", subtype: frame.subtype }];
    case "conversation_reset":
      return [{ kind: "notice", notice: "conversationReset" }];
    case "system":
      return systemMessageNotices(frame);
    case "assistant":
    case "user":
    case "stream_event":
    case "tool_progress":
    case "auth_status":
    case "tool_use_summary":
    case "rate_limit_event":
    case "prompt_suggestion":
    case "command_lifecycle":
      return [];
  }
}

function systemMessageNotices(
  frame: Extract<SdkFrame, { type: "system" }>,
): readonly NoticeElement[] {
  switch (frame.subtype) {
    case "notification":
      return [{ kind: "notice", notice: "notification", text: frame.text }];
    case "informational":
      return frame.level === "info"
        ? []
        : [
            {
              kind: "notice",
              notice: "informational",
              content: frame.content,
            },
          ];
    case "model_refusal_fallback":
    case "model_refusal_no_fallback":
      return [
        {
          kind: "notice",
          notice: "modelRefusal",
          content: frame.content,
          category: frame.api_refusal_category ?? undefined,
          explanation: frame.api_refusal_explanation ?? undefined,
          fallbackModel:
            frame.subtype === "model_refusal_fallback"
              ? frame.fallback_model
              : undefined,
        },
      ];
    case "init":
    case "compact_boundary":
    case "status":
    case "api_retry":
    case "control_request_progress":
    case "local_command_output":
    case "hook_started":
    case "hook_progress":
    case "hook_response":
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
    case "files_persisted":
    case "memory_recall":
    case "elicitation_complete":
    case "permission_denied":
    case "mirror_error":
    case "session_writes_lost":
      return [];
  }
}

/** The notices a session entry records: the `system` entries of the
 *  subtypes `systemMessageNotices` reads from frames. Such an entry has
 *  its frame's uuid (tests/sdk/notice-sources.test.ts), so a sink that
 *  drew the frame's notice replaces it with the entry's. A hook's
 *  `systemMessage` frame has no such entry (same test). */
export function entryNotices(entry: SessionEntry): readonly NoticeElement[] {
  if (entry.type !== "system" || entry.isSidechain === true) {
    return [];
  }
  const content = typeof entry.content === "string" ? entry.content : "";
  switch (entry.subtype) {
    case "informational":
      return entry.level === "info"
        ? []
        : [{ kind: "notice", notice: "informational", content }];
    case "model_refusal_fallback":
    case "model_refusal_no_fallback":
      // Field names as real session files record them: no live run can
      // provoke a refusal.
      return [
        {
          kind: "notice",
          notice: "modelRefusal",
          content,
          category: optionalString(entry.apiRefusalCategory),
          explanation: optionalString(entry.apiRefusalExplanation),
          fallbackModel:
            entry.subtype === "model_refusal_fallback"
              ? optionalString(entry.fallbackModel)
              : undefined,
        },
      ];
    case undefined:
    default:
      return [];
  }
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
