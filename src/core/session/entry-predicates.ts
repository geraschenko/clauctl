/**
 * Predicates over session entries that the entry rows, `format` and the
 * TUI share: what a human typed (`userTextKind`, `isPromptEntry`),
 * what an entry's message contains (`hasText`, `toolResultOnly`), the
 * CLI's interrupt marker (`interruptMarkerText`), whether a turn ended
 * abnormally (`abnormalStopReason`), and an entry's part in a tool
 * exchange as the CLI loader judges it (`isToolCallEntry` through
 * `isThinkingOnlyEntry`). For those, "stage N" is a stage of the loader's
 * pipeline and probe ids (e.g. p19) name its experiments; both are
 * specified in docs/derisk/compact-boundary-injection/FINDINGS.md, "The
 * load pipeline".
 */

import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../generated/util.ts";
import { extractTextContent } from "../generated/text.ts";
import {
  messageContent,
  queuedCommandPrompt,
  type SessionEntry,
} from "./file.ts";

export function hasText(entry: SessionEntry): boolean {
  return extractTextContent(messageContent(entry)).trim() !== "";
}

/** The stop_reason when it signals an abnormal end: present and neither of
 *  the two ordinary values. An aborted or errored turn's row stays
 *  visible through this even when its elements are hidden. */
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
  return isToolResultEntry(entry) && !hasText(entry);
}

/** The two assistant entries the CLI writes itself, under the marker model
 *  `<synthetic>`: an API error (flagged `isApiErrorMessage`; on the query
 *  stream, never sent to the API) and the "No response requested." entry
 *  with which a resumed CLI closes a turn the transcript left open
 *  (persisted with the next prompt, never on the query stream). Pinned by
 *  tests/sdk/synthetic-assistant.test.ts. */
export type SyntheticAssistantKind = "apiError" | "resumeTurnCloser";

/** Undefined for every entry that is not a `<synthetic>` assistant. */
export function syntheticAssistantKind(
  entry: SessionEntry,
): SyntheticAssistantKind | undefined {
  if (
    entry.type !== "assistant" ||
    !isRecord(entry.message) ||
    entry.message.model !== "<synthetic>"
  ) {
    return undefined;
  }
  return entry.isApiErrorMessage === true ? "apiError" : "resumeTurnCloser";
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
 *  mid-turn). */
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
    const writtenPart = written[i] ?? 0;
    const sincePart = since[i] ?? 0;
    if (writtenPart !== sincePart) {
      return writtenPart < sincePart;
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

/** Content blocks of an entry's API message ([] for non-array content). */
interface ContentBlock {
  type?: string;
  /** tool_use block id. */
  id?: string;
  /** tool_result block back-reference to its tool_use block id. */
  tool_use_id?: string;
}
export function entryContentBlocks(entry: SessionEntry): ContentBlock[] {
  const content = (entry.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? (content as ContentBlock[]) : [];
}

export function apiMessageIdOf(entry: SessionEntry): string | undefined {
  return (entry.message as { id?: string } | undefined)?.id;
}

/** The entry carries a tool_use block — the entry-level "tool call" whose
 *  pairing with its tool_result children preserved-uuids normalization
 *  guards. */
export function isToolCallEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "assistant" &&
    entryContentBlocks(entry).some((block) => block.type === "tool_use")
  );
}

/** The toolu_… tool_use block ids the entry carries. */
export function toolCallIdsOf(entry: SessionEntry): string[] {
  return entryContentBlocks(entry)
    .filter((block) => block.type === "tool_use")
    .flatMap((block) => (block.id === undefined ? [] : [block.id]));
}

/** The tool_use block ids the entry's tool_result blocks answer. */
export function toolResultIdsOf(entry: SessionEntry): string[] {
  return entryContentBlocks(entry)
    .filter((block) => block.type === "tool_result")
    .flatMap((block) =>
      block.tool_use_id === undefined ? [] : [block.tool_use_id],
    );
}

/** The entry carries a tool_result block (a call's user-side child). */
export function isToolResultEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "user" &&
    entryContentBlocks(entry).some((block) => block.type === "tool_result")
  );
}

/** The entry opens a turn: a user entry that is neither a tool result nor
 *  one the CLI writes inside a turn (a turn companion, a tool's injected
 *  message, a shutdown-stamped row). Stage 4 heals only the calls of a
 *  response no turn opener follows (FINDINGS "The load pipeline", stage 4).
 *  CLI-written continuation nudges also count as inside the turn natively;
 *  they are not modeled, since the CLI writes them only after a response
 *  with no unanswered call. */
export function opensTurn(entry: SessionEntry): boolean {
  return (
    entry.type === "user" &&
    !isToolResultEntry(entry) &&
    entry.turnCompanion !== true &&
    typeof entry.sourceToolUseID !== "string" &&
    entry.interruptedByShutdown !== true
  );
}

/** An entry the CLI writes under a tool call or result without being a
 *  member of the conversation's turn chain: an attachment, a non-boundary
 *  system entry, or a meta user entry (a skill body) — stage 3 recovers
 *  chains of them hanging off a parallel group (see file comment; pinned
 *  by the parallel-group skill-body test in tests/sdk/api-context.test.ts). */
export function isTailEntry(entry: SessionEntry): boolean {
  switch (entry.type) {
    case "attachment":
      return true;
    case "system":
      return entry.subtype !== "compact_boundary";
    case "user":
      return entry.isMeta === true && !isToolResultEntry(entry);
    case undefined:
    default:
      return false;
  }
}

/** Every content block is thinking — the shape stage 4 drops when a whole
 *  API-message group reduces to it (p19; see file comment). */
export function isThinkingOnlyEntry(entry: SessionEntry): boolean {
  const blocks = entryContentBlocks(entry);
  return (
    blocks.length > 0 &&
    blocks.every(
      (block) =>
        // The API's two thinking block kinds; the SDK's BetaContentBlock
        // union (node_modules/@anthropic-ai/sdk/resources/beta/messages/
        // messages.d.ts) is the reference for possible block types.
        // redacted_thinking is thinking the API returned encrypted;
        // classing it as thinking-kind follows the API's typing — the p19
        // probes exercised only plain thinking.
        block.type === "thinking" || block.type === "redacted_thinking",
    )
  );
}
