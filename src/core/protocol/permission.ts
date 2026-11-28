import type {
  PermissionResult,
  PermissionUpdate,
} from "@anthropic-ai/claude-agent-sdk";

/** One canUseTool call, serialized. Omits requestId (SDK-internal) and
 *  matchedAskRule (unobserved; add when a consumer needs it). The answer
 *  is the SDK's own PermissionResult — the socket exposes the SDK's full
 *  API — but the request has no SDK counterpart to reuse: what the SDK
 *  hands a host is the canUseTool argument list, serialized here. */
export interface PermissionRequest {
  toolUseId: string;
  /** When the daemon received the ask (epoch ms); orders `allPendingAsks`
   *  first come first served. */
  arrivedAt: number;
  toolName: string;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  blockedPath?: string;
  decisionReason?: string;
  /** The ask must not be approvable by one stray keystroke: the dialog
   *  opens on its decline row and takes no digit shortcut. */
  defaultToNo?: boolean;
  /** The ask must not offer a persistent "don't ask again" row: the rule
   *  it would write grants more than this ask's own action. */
  suppressAlwaysAllowRule?: boolean;
  /** The bridge's full prompt sentence; unpopulated over stdio today
   *  (docs/derisk/permission-prompt/FINDINGS.md) but the SDK says to
   *  prefer it when present. */
  title?: string;
  /** The CLI's user-facing tool name (`Greet` for `mcp__probe__greet`). */
  displayName?: string;
  /** The CLI's one-line subtitle (Bash description, file basename, url). */
  description?: string;
  /** The asking task's id (`task_started.task_id`) when the ask
   *  originates in a subagent; absent for the main agent. */
  agentId?: string;
}

/** How a pending ask ended; carries the decision so every observer (a
 *  second TUI, `tail`) sees what was answered, not just that it was. */
export type PermissionResolution = PermissionResult | { behavior: "cancelled" };

export const NOT_PENDING_ERROR = "permission not pending";

const ALLOW_FEEDBACK_PREFIX = "The user approved this tool call and added: ";

/** The hook context that hands allow feedback to the agent
 *  (docs/specs/permission-amend-allow.md). */
export function allowFeedbackContext(feedback: string): string {
  return `${ALLOW_FEEDBACK_PREFIX}${feedback}`;
}

/** The feedback in a context allowFeedbackContext made; undefined for any
 *  other hook's context. */
export function allowFeedbackOf(context: string): string | undefined {
  return context.startsWith(ALLOW_FEEDBACK_PREFIX)
    ? context.slice(ALLOW_FEEDBACK_PREFIX.length)
    : undefined;
}

/** How a hook context reads to the user: allow feedback as typed, any
 *  other hook's context under its hook name (`PostToolUse:Bash`). */
export function hookContextDisplayText(
  hookName: string,
  context: string,
): string {
  return allowFeedbackOf(context) ?? `${hookName}: ${context}`;
}

/** claude's opening for every user rejection; the SDK sends deny messages
 *  raw, so we prepend it ourselves. Pinned against claude's own wording by
 *  tests/sdk/api-context.test.ts. */
export const REJECTION_PREFIX =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). ";

/** claude's own plain-deny text, sent verbatim. */
export const PLAIN_DENY_MESSAGE = `${REJECTION_PREFIX}STOP what you are doing and wait for the user to tell you how to proceed.`;
