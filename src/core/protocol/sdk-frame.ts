/**
 * What the Query yields: the SDK's declared frames plus those the CLI
 * sends undeclared. Keepers: tests/sdk/harness.ts `query` fails any live
 * SDK test on a frame `knownSdkFrame` rejects; `stillUndeclared` below
 * fails typecheck once the SDK declares an `UndeclaredSdkFrame`.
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

/** Frames the CLI sends that the SDK does not declare. */
export type UndeclaredSdkFrame =
  CommandLifecycleFrame | UiInvalidateFrame | PermissionCheckStatusFrame;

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
  FrameClass<UndeclaredSdkFrame> & FrameClass<SDKMessage>,
] extends [never]
  ? true
  : false = true;
void stillUndeclared;

export type SdkFrame = SDKMessage | UndeclaredSdkFrame;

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
