/** Hook output: what a hook's run left in the session file, one
 *  well-formed `hook_*` attachment of a type tests/sdk/hook-events/
 *  pins. */

import type { HookEvent } from "@anthropic-ai/claude-agent-sdk";
import { err, ok, type Result } from "neverthrow";
import { isRecord } from "../generated/util.ts";

/** A `hook_*` attachment's payload, its names as on the wire
 *  (`toolUseID` → `toolUseId`); shapes pinned by
 *  tests/sdk/hook-events/generated/output-kinds.test.ts. */
export interface HookOutput {
  readonly hookName: string;
  readonly hookEvent: string;
  readonly toolUseId: string;
  readonly detail: HookOutputDetail;
}

export type HookOutputDetail =
  /** hook_additional_context */
  | { readonly kind: "context"; readonly content: readonly string[] }
  /** hook_success: any non-empty stdout; `content` is "" when the stdout
   *  was JSON (its parts land in their own entries). */
  | {
      readonly kind: "stdout";
      readonly content: string;
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
      readonly command: string;
      readonly durationMs: number;
    }
  /** hook_system_message */
  | { readonly kind: "message"; readonly content: string }
  /** hook_non_blocking_error */
  | {
      readonly kind: "error";
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
      readonly command: string;
      /** Undefined for exit 2 (an event that can't block). */
      readonly durationMs: number | undefined;
    }
  /** hook_blocking_error: exit 2 whose stderr is fed to the agent. */
  | {
      readonly kind: "blocked";
      readonly blockingError: string;
      readonly command: string;
    }
  /** hook_stopped_continuation: exit 2 that ends the turn. */
  | { readonly kind: "stopped"; readonly message: string };

export type HookOutputKind = HookOutputDetail["kind"];

/** Every output kind, in `--show`'s order. */
export const HOOK_OUTPUT_KINDS = [
  "context",
  "stdout",
  "message",
  "error",
  "blocked",
  "stopped",
] as const satisfies readonly HookOutputKind[];
// Fails to compile when HOOK_OUTPUT_KINDS misses a kind.
const everyHookOutputKindListed: HookOutputKind extends (typeof HOOK_OUTPUT_KINDS)[number]
  ? true
  : never = true;
void everyHookOutputKindListed;

/** The events whose hook output always names an earlier call (its
 *  `toolUseId` is the call's id); every other event's never does. Kept by
 *  tests/sdk/hook-events/timeline.ts, which marks a hook entry that
 *  disagrees. */
export const CALL_HOOK_EVENTS: ReadonlySet<HookEvent> = new Set<HookEvent>([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
]);

/** A `hook_*` attachment of an observed type whose payload breaks the
 *  shape the suite pins: an SDK drift a presentation warns about. */
export interface MalformedHookOutput {
  /** The attachment's `hook_*` type. */
  readonly type: string;
  /** The fields the payload lacks, as the suite pins them. */
  readonly reason: string;
}

/** Ok(undefined) for any other attachment, including a `hook_*` type the
 *  suite never observed (an attachment element then). */
export function hookOutputOf(
  attachment: unknown,
): Result<HookOutput | undefined, MalformedHookOutput> {
  if (!isRecord(attachment)) {
    return ok(undefined);
  }
  const detailResult = hookOutputDetail(attachment);
  if (detailResult === undefined) {
    return ok(undefined);
  }
  const type = String(attachment["type"]);
  const { hookName, hookEvent, toolUseID } = attachment;
  if (
    typeof hookName !== "string" ||
    typeof hookEvent !== "string" ||
    typeof toolUseID !== "string"
  ) {
    return err({ type, reason: "hookName, hookEvent, toolUseID: string" });
  }
  return detailResult
    .map((detail) => ({ hookName, hookEvent, toolUseId: toolUseID, detail }))
    .mapErr((reason) => ({ type, reason }));
}

function hookOutputDetail(
  attachment: Record<string, unknown>,
): Result<HookOutputDetail, string> | undefined {
  const { content, stdout, stderr, exitCode, command, durationMs } = attachment;
  switch (attachment["type"]) {
    case "hook_additional_context":
      return Array.isArray(content) &&
        content.every((line) => typeof line === "string")
        ? ok({ kind: "context", content })
        : err("content: string[]");
    case "hook_success":
      return typeof content === "string" &&
        typeof stdout === "string" &&
        typeof stderr === "string" &&
        typeof exitCode === "number" &&
        typeof command === "string" &&
        typeof durationMs === "number"
        ? ok({
            kind: "stdout",
            content,
            stdout,
            stderr,
            exitCode,
            command,
            durationMs,
          })
        : err(
            "content, stdout, stderr, command: string; exitCode, durationMs: number",
          );
    case "hook_system_message":
      return typeof content === "string"
        ? ok({ kind: "message", content })
        : err("content: string");
    case "hook_non_blocking_error":
      return typeof stdout === "string" &&
        typeof stderr === "string" &&
        typeof exitCode === "number" &&
        typeof command === "string" &&
        (durationMs === undefined || typeof durationMs === "number")
        ? ok({ kind: "error", stdout, stderr, exitCode, command, durationMs })
        : err("stdout, stderr, command: string; exitCode: number");
    case "hook_blocking_error": {
      const wireBlockingError = attachment["blockingError"];
      return isRecord(wireBlockingError) &&
        typeof wireBlockingError["blockingError"] === "string" &&
        typeof wireBlockingError["command"] === "string"
        ? ok({
            kind: "blocked",
            blockingError: wireBlockingError["blockingError"],
            command: wireBlockingError["command"],
          })
        : err("blockingError: {blockingError, command: string}");
    }
    case "hook_stopped_continuation": {
      const message = attachment["message"];
      return typeof message === "string"
        ? ok({ kind: "stopped", message })
        : err("message: string");
    }
    default:
      return undefined;
  }
}
