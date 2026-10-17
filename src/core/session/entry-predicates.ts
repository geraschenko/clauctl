/**
 * Predicates over session entries that the tree filters, the entry views
 * and the TUI share: what a human typed (`userTextKind`, `isPromptEntry`),
 * what an entry's message contains (`hasText`, `toolResultOnly`), the
 * CLI's interrupt marker (`interruptMarkerText`) and whether a turn ended
 * abnormally (`abnormalStopReason`).
 */

import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../generated/util.ts";
import { extractTextContent, hasContentBlock } from "../generated/text.ts";
import {
  messageContent,
  queuedCommandPrompt,
  type SessionEntry,
} from "./file.ts";

export function hasText(entry: SessionEntry): boolean {
  return extractTextContent(messageContent(entry)).trim() !== "";
}

/** The stop_reason when it signals an abnormal end: present and neither of
 *  the two ordinary values. Aborted/errored turns are kept visible by the
 *  filters through this. */
export function abnormalStopReason(entry: SessionEntry): string | undefined {
  const stopReason = isRecord(entry.message)
    ? entry.message.stop_reason
    : undefined;
  return typeof stopReason === "string" &&
    stopReason !== "end_turn" &&
    stopReason !== "tool_use"
    ? stopReason
    : undefined;
}

export function toolResultOnly(entry: SessionEntry): boolean {
  return (
    hasContentBlock(messageContent(entry), "tool_result") && !hasText(entry)
  );
}

/** The first CLI version that writes `origin` on user entries. Entries
 *  written earlier take the pre-origin fallback. */
const ORIGIN_FIELD_SINCE = "2.1.190";

/** Who wrote a user turn's text: the human (`prompt`) or the CLI
 *  (`injected`, e.g. isMeta text, task notifications). The names are the
 *  text's presentation-policy element kinds. */
export type UserTextKind = "prompt" | "injected";

/** The fields `userTextKind` reads: a session entry, or a stored
 *  message record (`entryToSessionMessage` copies `origin` and `version`). */
export interface StoredUserMessage {
  readonly type?: string;
  readonly origin?: unknown;
  readonly version?: unknown;
  readonly isMeta?: unknown;
  readonly message?: unknown;
}

/** Who wrote a stored user record's text (a non-user record:
 *  `injected`). Entries whose writer (`version`) knew the field carry the
 *  CLI's verdict in `origin`; older entries go through the pre-origin
 *  fallback (see docs/follow-ups/subagent-activity.md). Live frames use
 *  frameTextKind. */
export function userTextKind(stored: StoredUserMessage): UserTextKind {
  return stored.type === "user" &&
    (writtenBefore(stored.version, ORIGIN_FIELD_SINCE)
      ? preOriginHumanPrompt(stored)
      : isHumanOrigin(stored.origin))
    ? "prompt"
    : "injected";
}

/** Who wrote a live user frame's text. Live frames come from the pinned
 *  CLI, never an old one, so only `origin` decides: the daemon stamps
 *  `{ kind: "human" }` on prompts it submits
 *  (protocol-server/request-handlers.ts), and a frame without it is not
 *  human. */
export function frameTextKind(frame: {
  readonly origin?: unknown;
}): UserTextKind {
  return isHumanOrigin(frame.origin) ? "prompt" : "injected";
}

function isHumanOrigin(origin: unknown): boolean {
  return isRecord(origin) && origin.kind === "human";
}

const INTERRUPT_MARKER_PREFIX = "[Request interrupted";

/** The text of the CLI's interrupted-request marker, which the transcript
 *  shows as a notice rather than a prompt; undefined for any other user
 *  message. Takes an entry or a live user frame: the CLI sends the marker
 *  as both, neither carrying `origin` (pinned by
 *  tests/sdk/interrupt-marker.test.ts). */
export function interruptMarkerText(
  userMessage: SessionEntry | SDKUserMessage,
): string | undefined {
  if (
    ("origin" in userMessage && userMessage.origin !== undefined) ||
    !isRecord(userMessage.message)
  ) {
    return undefined;
  }
  const text = extractTextContent(userMessage.message.content).trim();
  return text.startsWith(INTERRUPT_MARKER_PREFIX) ? text : undefined;
}

/** A prompt the human typed, whichever way the CLI recorded it: a `user`
 *  entry (submitted idle) or a `queued_command` attachment (steered
 *  mid-turn). Compact summaries are prompt rows too for the filters, but
 *  not prompts. */
export function isPromptEntry(entry: SessionEntry): boolean {
  return (
    userTextKind(entry) === "prompt" || queuedCommandPrompt(entry) !== undefined
  );
}

/** `writerVersion` (dotted numeric) is older than `version`; a missing or
 *  unparsable version counts as older. */
function writtenBefore(writerVersion: unknown, version: string): boolean {
  if (typeof writerVersion !== "string") {
    return true;
  }
  const parse = (dotted: string): number[] | undefined => {
    const parts = dotted.split(".").map(Number);
    return parts.every(Number.isInteger) ? parts : undefined;
  };
  const written = parse(writerVersion);
  const since = parse(version);
  if (written === undefined || since === undefined) {
    return true;
  }
  for (let i = 0; i < Math.max(written.length, since.length); i += 1) {
    const a = written[i] ?? 0;
    const b = since[i] ?? 0;
    if (a !== b) {
      return a < b;
    }
  }
  return false;
}

// TEMPORARY — pre-2.1.190 fallback. Delete this block, ORIGIN_FIELD_SINCE
// and writtenBefore once sessions older than 2.1.190 no longer matter.
const PRE_ORIGIN_NON_HUMAN_PREFIXES = [
  "<command-",
  "<local-command-",
  "<bash-",
  INTERRUPT_MARKER_PREFIX,
];
/** Not isMeta, has text, text not starting with a known non-human prefix.
 *  Callers guard `type === "user"`. */
function preOriginHumanPrompt(stored: StoredUserMessage): boolean {
  const text = extractTextContent(
    isRecord(stored.message) ? stored.message.content : undefined,
  ).trim();
  return (
    stored.isMeta !== true &&
    text !== "" &&
    !PRE_ORIGIN_NON_HUMAN_PREFIXES.some((prefix) => text.startsWith(prefix))
  );
}
