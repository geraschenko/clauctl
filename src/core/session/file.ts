/**
 * The session transcript jsonl: locating it, reading it, and appending
 * synthetic compact-boundary entries (the set-context mechanism derisked in
 * docs/derisk/compact-boundary-injection/FINDINGS.md). Probe ids in comments
 * (e.g. p0b/p0c) cite the experiments in that file. Reads the file directly
 * rather than through the SDK's @alpha importSessionToStore: direct access
 * avoids the alpha dependency, and the path is needed for appending anyway.
 */

import type { UUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  openSync,
  readFileSync,
  readSync,
} from "node:fs";
import { join } from "node:path";
import type {
  SDKMessage,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { LineReader, type Line } from "line-follower";
import { err, ok, type Result } from "neverthrow";
import { isRecord } from "../generated/util.ts";

/** One parsed jsonl line, verbatim. Known fields typed, everything else kept. */
export interface SessionEntry {
  uuid?: UUID;
  parentUuid?: UUID | null;
  logicalParentUuid?: UUID | null;
  type?: string;
  subtype?: string;
  [key: string]: unknown;
}

/** An entry that carries a uuid: what tree rows and byUuid values are. */
export type UuidEntry = SessionEntry & { uuid: UUID };

export function hasUuid(entry: SessionEntry): entry is UuidEntry {
  return entry.uuid !== undefined;
}

/** getSessionMessages' runtime objects also carry `timestamp`, absent from
 *  the SDK's declared SessionMessage type; entry-derived output matches the
 *  wire shape. `tool_use_result` (the entry's camelCase `toolUseResult`) is
 *  declared on SDKUserMessage but not on SessionMessage; replayed user
 *  messages carry it so tool views see the same structured results live and
 *  replayed (equality pinned by tests/sdk/ask-user-question.test.ts, 4.1). */
export type SessionMessageOnWire = SessionMessage & {
  timestamp?: string;
  tool_use_result?: unknown;
  origin?: unknown;
  version?: string;
};

/** The SDK's entry→SessionMessage mapping (user/assistant only;
 *  isMeta/isSidechain excluded, and so is the uuid-less shape a real
 *  transcript entry never takes; parent_tool_use_id always null in
 *  getSessionMessages output, parent_agent_id null for the main
 *  transcript). */
export function entryToSessionMessage(
  entry: SessionEntry,
): SessionMessageOnWire | undefined {
  if (
    (entry.type !== "user" && entry.type !== "assistant") ||
    entry.uuid === undefined ||
    entry.isMeta === true ||
    entry.isSidechain === true
  ) {
    return undefined;
  }
  return {
    type: entry.type,
    uuid: entry.uuid,
    session_id: entry.sessionId as string,
    message: entry.message,
    parent_tool_use_id: null,
    // Runtime field required by the declared SessionMessage contract.
    parent_agent_id: null,
    ...(typeof entry.timestamp === "string" && {
      timestamp: entry.timestamp,
    }),
    ...(entry.toolUseResult !== undefined && {
      tool_use_result: entry.toolUseResult,
    }),
    // Beyond the SDK's mapping: userTextKind classifies stored records by
    // these, as it does entries.
    ...(entry.origin !== undefined && { origin: entry.origin }),
    ...(typeof entry.version === "string" && { version: entry.version }),
  };
}

/** The query-stream echo of an entry the daemon wrote itself
 *  (protocol-server/set-context.ts `buildBoundaryEntries`): the boundary as the CLI's compact_boundary
 *  message, the summary as the user message native compaction emits
 *  (docs/derisk/stream-classification/captures/events.jsonl:150). A
 *  transcript recognizes the summary frame as the boundary's anchor, not
 *  by any flag on the message. */
export function appendedEntryToSdkMessage(entry: SessionEntry): SDKMessage {
  if (entry.subtype === "compact_boundary") {
    const metadata = entry.compactMetadata as {
      preTokens: number;
      preservedMessages: { anchorUuid: UUID; uuids: UUID[] };
    };
    return {
      type: "system",
      subtype: "compact_boundary",
      uuid: entry.uuid as UUID,
      session_id: entry.sessionId as string,
      compact_metadata: {
        trigger: "manual",
        pre_tokens: metadata.preTokens,
        preserved_messages: {
          anchor_uuid: metadata.preservedMessages.anchorUuid,
          uuids: metadata.preservedMessages.uuids,
        },
      },
    };
  }
  const message = entryToSessionMessage(entry);
  if (message === undefined || message.type !== "user") {
    throw new Error(`not a daemon-appended entry: ${String(entry.uuid)}`);
  }
  return message as SDKMessage;
}

/** A steered message — one queued mid-turn and absorbed at a tool result
 *  — is recorded not as a `user` entry but as a `queued_command`
 *  attachment after that result (docs/derisk/uuid-stamping/), carrying
 *  the message's content verbatim: a string, or its content blocks
 *  (tests/sdk/steer-slash-command.test.ts). Undefined for every other
 *  entry. */
function queuedCommandAttachment(
  entry: SessionEntry,
): { prompt: string | readonly unknown[]; source_uuid?: unknown } | undefined {
  if (
    entry.type !== "attachment" ||
    !isRecord(entry.attachment) ||
    entry.attachment.type !== "queued_command"
  ) {
    return undefined;
  }
  const prompt = entry.attachment.prompt;
  return typeof prompt === "string" || Array.isArray(prompt)
    ? { prompt, source_uuid: entry.attachment.source_uuid }
    : undefined;
}

/** A `hook_additional_context` attachment's payload: context a hook
 *  handed the agent, its names as on the wire (`toolUseID` →
 *  `toolUseId`). */
export interface HookAdditionalContext {
  readonly hookName: string;
  readonly hookEvent: string;
  readonly toolUseId: string;
  readonly content: readonly string[];
}

/** An entry's `attachment` payload of type `hook_additional_context`
 *  (tests/sdk/amend-allow.test.ts, which covers clauctl's own PostToolUse
 *  hook only). Undefined for every other payload. */
export function hookAdditionalContext(
  attachment: unknown,
): HookAdditionalContext | undefined {
  if (!isRecord(attachment) || attachment.type !== "hook_additional_context") {
    return undefined;
  }
  const { toolUseID, hookName, hookEvent, content } = attachment;
  if (
    typeof toolUseID !== "string" ||
    typeof hookName !== "string" ||
    typeof hookEvent !== "string" ||
    !Array.isArray(content) ||
    !content.every((line) => typeof line === "string")
  ) {
    // TODO: a malformed hook_additional_context breaks our SDK
    // expectation; return a Result carrying the validation failure so a
    // presentation can warn, with the move from throws to neverthrow.
    return undefined;
  }
  return { toolUseId: toolUseID, hookName, hookEvent, content };
}

/** The `content` of the entry's message: a string or content blocks. */
export function messageContent(entry: SessionEntry): unknown {
  return isRecord(entry.message) ? entry.message.content : undefined;
}

/** The prompt text of a steered message: its string content, or its text
 *  blocks joined by newlines; undefined for every other entry. */
export function queuedCommandPrompt(entry: SessionEntry): string | undefined {
  const prompt = queuedCommandAttachment(entry)?.prompt;
  if (typeof prompt === "string" || prompt === undefined) {
    return prompt;
  }
  return prompt
    .flatMap((block) =>
      isRecord(block) && block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join("\n");
}

/** The uuid of the prompt a `queued_command` attachment records (the
 *  steer's own transcript identity); undefined for every other entry. */
export function queuedCommandSourceUuid(entry: SessionEntry): UUID | undefined {
  const sourceUuid = queuedCommandAttachment(entry)?.source_uuid;
  return typeof sourceUuid === "string" ? (sourceUuid as UUID) : undefined;
}

/** The boundary fields `MessageControl`'s compaction variant carries. */
export interface CompactionMetadata {
  readonly trigger?: string;
  readonly preTokens?: number;
}

/** The validated part of a boundary's `compactMetadata`: the boundary
 *  fact is never dropped, a malformed field is just omitted. */
export function compactionMetadata(entry: SessionEntry): CompactionMetadata {
  const metadata = entry.compactMetadata as
    { trigger?: unknown; preTokens?: unknown } | undefined;
  return {
    ...(typeof metadata?.trigger === "string" && {
      trigger: metadata.trigger,
    }),
    ...(typeof metadata?.preTokens === "number" && {
      preTokens: metadata.preTokens,
    }),
  };
}

/** The CLI's project-directory encoding: cwd with [^a-zA-Z0-9] → "-". */
export function projectKey(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/** <configDir>/projects/<projectKey>/<sessionId>.jsonl. configDir is explicit:
 *  the caller resolves it the same way the CLI child does (CLAUDE_CONFIG_DIR
 *  from the child's env if set, else ~/.claude). */
export function sessionFilePath(
  configDir: string,
  cwd: string,
  sessionId: UUID,
): string {
  return join(configDir, "projects", projectKey(cwd), `${sessionId}.jsonl`);
}

/** A line's bytes in the file, terminator included. */
export interface ByteRange {
  offset: number;
  length: number;
}

export interface ParsedEntry {
  entry: SessionEntry;
  range: ByteRange;
}

/** A terminated line that is not a JSON object. */
export interface MalformedLine {
  range: ByteRange;
  /** 1-based, blank lines counted. */
  lineNumber: number;
  reason: "not-json" | "not-object";
}

export function malformedLineMessage(line: MalformedLine): string {
  return line.reason === "not-json"
    ? "malformed session file line"
    : "session file line is not an object";
}

/** One session-file line as an entry; undefined for a blank line. Both
 *  writers terminate records with bare LF; a CRLF file would still parse,
 *  since the retained '\r' is JSON whitespace. A line that is not a JSON
 *  object is real corruption, reported as a `MalformedLine` in its file
 *  position among the entries; the caller decides (whole-file readers throw
 *  via `entryOrThrow` — silently dropping it would let chain computation and
 *  file mutation proceed against incomplete history; a live follower reports
 *  it and keeps following). */
export function parseEntryLine(
  line: Line,
): Result<ParsedEntry, MalformedLine> | undefined {
  if (line.text.trim() === "") {
    return undefined;
  }
  const range = { offset: line.byteOffset, length: line.byteLength };
  const malformed = (reason: MalformedLine["reason"]) =>
    err({ range, lineNumber: line.lineNumber, reason });
  let value: unknown;
  try {
    value = JSON.parse(line.text);
  } catch {
    return malformed("not-json");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return malformed("not-object");
  }
  return ok({ entry: value as SessionEntry, range });
}

/** The entries of `bytes`, with ranges relative to its start (file
 *  positions when `bytes` starts at byte zero); a torn final line is
 *  skipped. */
function parseEntryLines(bytes: Buffer): Result<ParsedEntry, MalformedLine>[] {
  return new LineReader()
    .push(bytes)
    .flatMap((line) => parseEntryLine(line) ?? []);
}

/** The error a malformed line is for consumers that treat it as corruption. */
export function malformedLineError(
  filePath: string,
  line: MalformedLine,
): Error {
  return new Error(
    `${filePath}:${line.lineNumber}: ${malformedLineMessage(line)}`,
  );
}

/** The whole-file readers' corruption policy: a malformed line throws. */
export function entryOrThrow(
  filePath: string,
  line: Result<ParsedEntry, MalformedLine>,
): ParsedEntry {
  if (line.isErr()) {
    throw malformedLineError(filePath, line.error);
  }
  return line.value;
}

/** A torn final line is skipped. */
export function readSessionEntries(filePath: string): SessionEntry[] {
  return parseEntryLines(readFileSync(filePath)).map(
    (line) => entryOrThrow(filePath, line).entry,
  );
}

/** The entries at `ranges` (as reported by parseEntryLine), each read
 *  and parsed on its own without touching the rest of the file. One pread
 *  per range in the caller's order: measured at ~2 µs per range against
 *  ~7 µs per entry to JSON.parse, so coalescing or sorting ranges would
 *  not pay. A range that no longer holds exactly one terminated entry line
 *  is stale (the file was rewritten) and throws, as a malformed line does. */
export function readEntriesAt(
  filePath: string,
  ranges: readonly ByteRange[],
): SessionEntry[] {
  const fd = openSync(filePath, "r");
  try {
    return ranges.map((range) => {
      const buffer = Buffer.alloc(range.length);
      const bytesRead = readSync(fd, buffer, 0, range.length, range.offset);
      const parsed = parseEntryLines(buffer.subarray(0, bytesRead)).map(
        (line) => entryOrThrow(filePath, line),
      );
      if (parsed.length !== 1) {
        throw new Error(
          `${filePath}: byte range ${range.offset}+${range.length} does not hold one entry line`,
        );
      }
      return parsed[0]!.entry;
    });
  } finally {
    closeSync(fd);
  }
}

/** Entry lookup by uuid; the FIRST occurrence wins on a duplicate uuid, so
 *  displayed position and displayed payload come from the same occurrence.
 *  Duplicated uuids are a legal file shape — the CLI re-persists
 *  dropped-from-context history, sometimes with mutated payloads (see
 *  docs/derisk/cli-history-repersistence/FINDINGS.md). The loader model
 *  (tree/loader.ts loadedContext) deliberately stays last-wins: it mirrors
 *  Claude's actual uuid-keyed loading, not canonical display. */
export function entriesByUuid(
  entries: readonly SessionEntry[],
): Map<UUID, SessionEntry> {
  const byUuid = new Map<UUID, SessionEntry>();
  for (const entry of entries) {
    if (entry.uuid !== undefined && !byUuid.has(entry.uuid)) {
      byUuid.set(entry.uuid, entry);
    }
  }
  return byUuid;
}

/** All entries in ONE write() call, boundary line first (native file order,
 *  p0b/p0c; see file comment) — a crash can tear only the tail of the single
 *  write. */
export function appendSessionEntries(
  filePath: string,
  entries: SessionEntry[],
): void {
  appendFileSync(
    filePath,
    entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
  );
}
