/**
 * What the Query yields: the SDK's declared frames, those the CLI sends
 * undeclared, and those it can send that no test has provoked (unpinned).
 * Keepers: tests/sdk/harness.ts `query` fails any live SDK test on a
 * frame `knownSdkFrame` rejects and on an unpinned one; `stillUndeclared`
 * below fails typecheck once the SDK declares one of ours.
 */

import type { UUID } from "node:crypto";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { stringField } from "../generated/util.ts";

/** Sent per uuid-stamped submission; absent from sdk.d.ts. */
export interface CommandLifecycleFrame {
  type: "command_lifecycle";
  command_uuid: UUID;
  state: "queued" | "started" | "completed" | "cancelled";
  uuid: UUID;
  session_id: string;
}

/** Tells a client that draws mod surfaces (the CLI's mods UI engine) that
 *  a render went stale; absent from sdk.d.ts. Declared as far as clauctl
 *  reads it: clauctl draws no mod surface. */
export interface UiInvalidateFrame {
  type: "system";
  subtype: "ui_invalidate";
  uuid: UUID;
  session_id: string;
}

/** Brackets a tool call's long wait on auto mode's safety check:
 *  `checking` once the call has waited about four seconds, `done` when
 *  that wait ends (tests/sdk/permission-check-status.test.ts). Absent from
 *  sdk.d.ts. */
export interface PermissionCheckStatusFrame {
  type: "system";
  subtype: "permission_check_status";
  tool_use_id: string;
  /** The subagent whose call it is; absent for the main agent's. */
  agent_id?: string;
  status: "checking" | "done";
  uuid: UUID;
  session_id: string;
}

/** What the frames below share with every `system` frame. */
interface UndeclaredSystemFrame {
  type: "system";
  uuid: UUID;
  session_id: string;
}

/** The turn moved to the fallback model because the primary model failed.
 *  `content` is the CLI's wording of the switch. The session file holds
 *  an entry with the same uuid. `trigger` is an open set (`model_not_found` is
 *  the one seen). Absent from sdk.d.ts; pinned, like the five frames
 *  below, by tests/sdk/undeclared-system-frames.test.ts. */
export interface ModelFallbackFrame extends UndeclaredSystemFrame {
  subtype: "model_fallback";
  trigger: string;
  original_model: string;
  fallback_model: string;
  content: string;
}

/** The conversation stopped sending effort per turn, because the API
 *  refused it. Absent from sdk.d.ts. */
export interface PerTurnEffortChangedFrame extends UndeclaredSystemFrame {
  subtype: "per_turn_effort_changed";
  per_turn_effort_active: false;
}

/** A Bash call's command and output look like work on a kind of app
 *  (`ios_app`, `android_app`, …; an open set). Absent from sdk.d.ts. */
export interface DevIntentFrame extends UndeclaredSystemFrame {
  subtype: "dev_intent";
  kind: string;
  /** The evidence, such as `ios_command`. */
  trigger?: string;
}

/** A Bash call changed repository state: `kind` is `commit`, `push`,
 *  `merge` or `rebase` (an open set). A prompt to re-read git state, not a
 *  claim about it. Absent from sdk.d.ts. */
export interface VcsStateChangedFrame extends UndeclaredSystemFrame {
  subtype: "vcs_state_changed";
  kind: string;
  /** Where the shell was when the command finished. */
  cwd: string;
  branch?: string;
}

/** A Bash call opened or touched a pull request, as read from the
 *  command and its output: `url` is unverified text. Absent from
 *  sdk.d.ts. */
export interface CodeChangePublishedFrame extends UndeclaredSystemFrame {
  subtype: "code_change_published";
  provider: string;
  url: string;
  repo: string;
  identifier: string;
  /** `created`, `edited`, `merged`, `pushed`, …: an open set. */
  action?: string;
}

/** The session's name: sent at startup when the session has one (it can
 *  precede `system/init`). Absent from sdk.d.ts. */
export interface SessionTitleChangedFrame extends UndeclaredSystemFrame {
  subtype: "session_title_changed";
  title: string;
}

/** Frames the CLI sends that the SDK does not declare. Which undeclared
 *  frames can reach clauctl, and why the rest stay out:
 *  docs/derisk/undeclared-system-frames/FINDINGS.md. */
export type UndeclaredSdkFrame =
  | CommandLifecycleFrame
  | UiInvalidateFrame
  | PermissionCheckStatusFrame
  | ModelFallbackFrame
  | PerTurnEffortChangedFrame
  | DevIntentFrame
  | VcsStateChangedFrame
  | CodeChangePublishedFrame
  | SessionTitleChangedFrame;

/** The `system` subtypes of an `UnpinnedSystemFrame`. Source: the CLI
 *  2.1.337 binary, as read in
 *  docs/derisk/undeclared-system-frames/FINDINGS.md ("Can arrive, not
 *  pinned"); no test keeps this list. To pin one:
 *  docs/follow-ups/undeclared-frames-unpinned.md. */
const UNPINNED_SYSTEM_SUBTYPES = {
  ui_log: true,
  ui_toast: true,
  ui_status: true,
  ui_placed: true,
  ui_panes: true,
  ui_scroll: true,
  ui_focus: true,
  session_metadata: true,
  feedback_draft_queued: true,
} as const;

/** A `system` frame the CLI can send by its own code and that no SDK test
 *  has provoked. Only its subtype is known: the fields below are assumed from every
 *  other `system` frame, and nothing reads any further field. It is accepted so that its arrival raises no `unknown-frame`
 *  anomaly. Once a test provokes one, it becomes an `UndeclaredSdkFrame`
 *  with its fields. */
export interface UnpinnedSystemFrame extends UndeclaredSystemFrame {
  subtype: keyof typeof UNPINNED_SYSTEM_SUBTYPES;
}

export function isUnpinnedSystemFrame(
  frame: SdkFrame,
): frame is UnpinnedSystemFrame {
  return (
    frame.type === "system" &&
    Object.hasOwn(UNPINNED_SYSTEM_SUBTYPES, frame.subtype)
  );
}

/** What `knownSdkFrame` tells frames apart by: `type`, or `type/subtype`
 *  for a `system` frame. */
type FrameClass<Frame> = Frame extends { type: "system"; subtype: string }
  ? `system/${Frame["subtype"]}`
  : Frame extends { type: string }
    ? Frame["type"]
    : never;

// Fails to compile when the SDK declares one of these frames: delete ours
// and use the SDK's.
const stillUndeclared: [
  FrameClass<UndeclaredSdkFrame | UnpinnedSystemFrame> & FrameClass<SDKMessage>,
] extends [never]
  ? true
  : false = true;
void stillUndeclared;

export type SdkFrame = SDKMessage | UndeclaredSdkFrame | UnpinnedSystemFrame;

type SystemSubtype = Extract<SdkFrame, { type: "system" }>["subtype"];

const KNOWN_FRAME_TYPES = {
  assistant: true,
  user: true,
  result: true,
  system: true,
  stream_event: true,
  tool_progress: true,
  auth_status: true,
  tool_use_summary: true,
  rate_limit_event: true,
  prompt_suggestion: true,
  conversation_reset: true,
  command_lifecycle: true,
} satisfies Record<SdkFrame["type"], true>;

const KNOWN_SYSTEM_SUBTYPES = {
  api_retry: true,
  background_tasks_changed: true,
  commands_changed: true,
  compact_boundary: true,
  control_request_progress: true,
  elicitation_complete: true,
  files_persisted: true,
  hook_progress: true,
  hook_response: true,
  hook_started: true,
  informational: true,
  local_command_output: true,
  memory_recall: true,
  mirror_error: true,
  model_refusal_fallback: true,
  model_refusal_no_fallback: true,
  notification: true,
  permission_check_status: true,
  permission_denied: true,
  plugin_install: true,
  session_state_changed: true,
  session_writes_lost: true,
  status: true,
  init: true,
  task_notification: true,
  task_progress: true,
  task_started: true,
  task_updated: true,
  thinking_tokens: true,
  ui_invalidate: true,
  model_fallback: true,
  per_turn_effort_changed: true,
  dev_intent: true,
  vcs_state_changed: true,
  code_change_published: true,
  session_title_changed: true,
  ...UNPINNED_SYSTEM_SUBTYPES,
  worker_shutting_down: true,
} satisfies Record<SystemSubtype, true>;

/** `frame` as an `SdkFrame` when its `type` (and `subtype`, for a
 *  `system` frame) is one we know; undefined for a surprise. */
export function knownSdkFrame(frame: unknown): SdkFrame | undefined {
  if (typeof frame !== "object" || frame === null) return undefined;
  const { type, subtype } = frame as { type?: unknown; subtype?: unknown };
  if (typeof type !== "string" || !Object.hasOwn(KNOWN_FRAME_TYPES, type)) {
    return undefined;
  }
  if (
    type === "system" &&
    (typeof subtype !== "string" ||
      !Object.hasOwn(KNOWN_SYSTEM_SUBTYPES, subtype))
  ) {
    // Only `system` is checked by subtype: its subtypes are the set that
    // grows between CLI versions, and code switches on them
    // (`systemMessageNotices`) with no fallback.
    return undefined;
  }
  return frame as SdkFrame;
}

/** `type/subtype` of an unknown frame: `?` for a missing type, no suffix
 *  for a missing subtype. */
export function unknownFrameClass(frame: unknown): string {
  const type = stringField(frame, "type") ?? "?";
  const subtype = stringField(frame, "subtype");
  return subtype === undefined ? type : `${type}/${subtype}`;
}
