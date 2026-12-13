/**
 * Session-file entries for tests. Each builder takes one optional
 * argument holding only what the test cares about: entry fields, spread
 * over the defaults as they are, and a few named fields that reach inside
 * a nested one (`text`, `content`, `apiMessageId`, `preTokens`). A call site then shows exactly
 * what is different about its entry. The uuid is fresh unless given, so a
 * test builds a chain by passing one entry's uuid as the next one's
 * `parentUuid`.
 */

import { newEntryId, newSessionId, type EntryId } from "../ids.ts";
import type { SessionEntry, UuidEntry } from "./file.ts";

/** Entry fields to set, over a builder's defaults. */
type EntryOverrides = SessionEntry;

/** A user message's content: `text`, or the whole `content` (a string or
 *  blocks) when the test is about its shape. */
interface UserContent {
  text?: string;
  content?: unknown;
}

/** A user entry with text that the CLI did not attribute to the human
 *  (command echo, isMeta expansion, task notification): origin-era writer,
 *  no `origin`. */
export function nonHumanUserEntry({
  text = "hi",
  content = text,
  ...overrides
}: EntryOverrides & UserContent = {}): UuidEntry {
  return {
    type: "user",
    uuid: newEntryId(),
    parentUuid: null,
    version: "2.1.337",
    message: { role: "user", content },
    ...overrides,
  };
}

/** A prompt the human typed. */
export function userEntry(
  overrides: EntryOverrides & UserContent = {},
): UuidEntry {
  return nonHumanUserEntry({ origin: { kind: "human" }, ...overrides });
}

/** A text reply that ended its turn. Each gets its own API message id
 *  unless one is given: distinct turns never share one in real files, and
 *  a shared id means a parallel group. `content` replaces the one text
 *  block; `model`, `usage` and `stopReason` are what the message reports. */
export function assistantEntry({
  text = "ok",
  content = [{ type: "text", text }],
  apiMessageId,
  model,
  usage = {},
  stopReason = "end_turn",
  ...overrides
}: EntryOverrides & {
  text?: string;
  content?: unknown;
  apiMessageId?: string;
  stopReason?: string | null;
  model?: string;
  usage?: Record<string, number>;
} = {}): UuidEntry {
  const uuid = overrides.uuid ?? newEntryId();
  return {
    type: "assistant",
    parentUuid: null,
    message: {
      role: "assistant",
      id: apiMessageId ?? `msg-${uuid}`,
      content,
      stop_reason: stopReason,
      usage,
      ...(model !== undefined && { model }),
    },
    ...overrides,
    uuid,
  };
}

/** A manual compaction's boundary. It preserves `preservedUuids` (nothing
 *  unless given), is anchored at `anchorUuid` (itself unless given), and
 *  reports `preTokens` tokens before the compaction. */
export function boundaryEntry({
  preservedUuids = [],
  anchorUuid,
  preTokens = 100,
  ...overrides
}: EntryOverrides & {
  preservedUuids?: EntryId[];
  anchorUuid?: EntryId;
  preTokens?: number;
} = {}): UuidEntry {
  const uuid = overrides.uuid ?? newEntryId();
  return {
    type: "system",
    subtype: "compact_boundary",
    parentUuid: null,
    logicalParentUuid: null,
    content: "Conversation compacted",
    isMeta: false,
    level: "info",
    compactMetadata: {
      trigger: "manual",
      preTokens,
      preservedMessages: {
        anchorUuid: anchorUuid ?? uuid,
        uuids: preservedUuids,
        allUuids: preservedUuids,
      },
    },
    ...overrides,
    uuid,
  };
}

/** A compaction's summary; its `parentUuid` is the boundary. */
export function summaryEntry({
  text = "summary text",
  ...overrides
}: EntryOverrides & { text?: string } = {}): UuidEntry {
  return {
    uuid: newEntryId(),
    parentUuid: null,
    type: "user",
    message: { role: "user", content: text },
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    ...overrides,
  };
}

/** A non-boundary system entry. */
export function systemEntry(overrides: EntryOverrides = {}): UuidEntry {
  return {
    uuid: newEntryId(),
    parentUuid: null,
    type: "system",
    subtype: "turn_duration",
    ...overrides,
  };
}

/** An assistant tool-call entry; parallel calls share `apiMessageId`. */
export function callEntry({
  apiMessageId,
  callId,
  ...overrides
}: EntryOverrides & { apiMessageId: string; callId: string }): UuidEntry {
  return {
    uuid: newEntryId(),
    parentUuid: null,
    type: "assistant",
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "tool_use", id: callId, name: "Bash", input: {} }],
    },
    ...overrides,
  };
}

/** The result of `call`, as its child. */
export function resultEntry(
  call: UuidEntry,
  overrides: EntryOverrides = {},
): UuidEntry {
  const callId = (call.message as { content: { id: string }[] }).content[0]!.id;
  return {
    uuid: newEntryId(),
    parentUuid: call.uuid,
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: callId, content: "ok" }],
    },
    ...overrides,
  };
}

/** An assistant entry holding one thinking block. */
export function thinkingEntry({
  apiMessageId,
  ...overrides
}: EntryOverrides & { apiMessageId: string }): UuidEntry {
  return {
    uuid: newEntryId(),
    parentUuid: null,
    type: "assistant",
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "thinking", thinking: "hm", signature: "sig" }],
    },
    ...overrides,
  };
}

/** Session ba00041e's Skill-in-a-parallel-group shape: three calls, the
 *  Skill result's tail (skill body, attachment) written before the last
 *  call's result; the skill body's timestamp precedes its result's, so only
 *  file order places it correctly. */
export function skillTailFixture(): {
  entries: UuidEntry[];
  next: UuidEntry;
} {
  const sessionId = newSessionId();
  const messageId = "msg_skill_group";
  const u1 = userEntry({ sessionId });
  const callA = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_A",
    timestamp: "T1",
  });
  const callSkill = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_S",
    timestamp: "T2",
  });
  const callC = callEntry({
    parentUuid: callSkill.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_C",
    timestamp: "T3",
  });
  const resultA = resultEntry(callA, { sessionId, timestamp: "T4" });
  const resultSkill = resultEntry(callSkill, { sessionId, timestamp: "T6" });
  const skillBody: UuidEntry = {
    ...userEntry({
      parentUuid: resultSkill.uuid,
      sessionId,
      text: "skill body",
    }),
    isMeta: true,
    timestamp: "T5",
  };
  const attachment: UuidEntry = {
    uuid: newEntryId(),
    parentUuid: skillBody.uuid,
    type: "attachment",
    sessionId,
    timestamp: "T7",
    attachment: { type: "command_permissions", allowedTools: [] },
  };
  const resultC = resultEntry(callC, { sessionId, timestamp: "T8" });
  return {
    entries: [
      u1,
      callA,
      callSkill,
      callC,
      resultA,
      resultSkill,
      skillBody,
      attachment,
      resultC,
    ],
    next: userEntry({ parentUuid: resultC.uuid, sessionId }),
  };
}
