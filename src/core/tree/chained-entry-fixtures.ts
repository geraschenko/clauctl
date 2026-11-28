/**
 * Session-file entries for tests of the file's structure (trees, relinking,
 * compaction, tool groups): each builder mints a fresh uuid and takes its
 * parent and session, so a test builds a chain by passing one entry's uuid
 * to the next. Tests that choose their uuids and texts use
 * src/core/session/entry-fixtures.ts.
 */

import {
  newEntryId,
  newSessionId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import { randomUUID } from "node:crypto";
import type { SessionEntry } from "../session/file.ts";

const entryId = (): EntryId => newEntryId();

export function userEntry(
  parentUuid: EntryId | null,
  sessionId: SessionId,
  text = "hi",
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid,
    type: "user",
    sessionId,
    message: { role: "user", content: text },
  };
}

/** A text reply. Each gets its own API message id unless one is given:
 *  distinct turns never share one in real files, and a shared id means a
 *  parallel group. */
export function assistantEntry(
  parentUuid: EntryId | null,
  sessionId: SessionId,
  apiMessageId = `msg_${randomUUID().slice(0, 8)}`,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid,
    type: "assistant",
    sessionId,
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "text", text: "ok" }],
    },
  };
}

export function boundaryEntry(params: {
  sessionId: SessionId;
  uuids: EntryId[];
  anchor: "own" | EntryId;
  logicalParentUuid?: EntryId;
}): SessionEntry & { uuid: EntryId } {
  const boundaryEntryId = entryId();
  return {
    uuid: boundaryEntryId,
    parentUuid: null,
    logicalParentUuid: params.logicalParentUuid ?? null,
    type: "system",
    subtype: "compact_boundary",
    sessionId: params.sessionId,
    compactMetadata: {
      trigger: "manual",
      preservedMessages: {
        anchorUuid: params.anchor === "own" ? boundaryEntryId : params.anchor,
        uuids: params.uuids,
        allUuids: params.uuids,
      },
    },
  };
}

/** A non-boundary system entry. */
export function systemEntry(
  parentUuid: EntryId | null,
  sessionId: SessionId,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid,
    type: "system",
    subtype: "turn_duration",
    sessionId,
  };
}

/** A boundary carrying no modeled metadata (no preservedMessages). */
export function bareBoundaryEntry(
  sessionId: SessionId,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid: null,
    logicalParentUuid: null,
    type: "system",
    subtype: "compact_boundary",
    sessionId,
    compactMetadata: { trigger: "auto" },
  };
}

export function summaryEntry(
  boundaryEntryId: EntryId,
  sessionId: SessionId,
  presetEntryId?: EntryId,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: presetEntryId ?? entryId(),
    parentUuid: boundaryEntryId,
    type: "user",
    sessionId,
    message: { role: "user", content: "summary text" },
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
  };
}

/** An assistant tool-call entry; parallel calls share apiMessageId. */
export function callEntry(
  parentUuid: EntryId | null,
  sessionId: SessionId,
  apiMessageId: string,
  callId: string,
  timestamp?: string,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid,
    type: "assistant",
    sessionId,
    ...(timestamp !== undefined && { timestamp }),
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "tool_use", id: callId, name: "Bash", input: {} }],
    },
  };
}

export function resultEntry(
  call: SessionEntry & { uuid: EntryId },
  sessionId: SessionId,
  timestamp?: string,
): SessionEntry & { uuid: EntryId } {
  const callId = (call.message as { content: { id: string }[] }).content[0]!.id;
  return {
    uuid: entryId(),
    parentUuid: call.uuid,
    type: "user",
    sessionId,
    ...(timestamp !== undefined && { timestamp }),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: callId, content: "ok" }],
    },
  };
}

export function thinkingEntry(
  parentUuid: EntryId | null,
  sessionId: SessionId,
  apiMessageId: string,
  timestamp?: string,
): SessionEntry & { uuid: EntryId } {
  return {
    uuid: entryId(),
    parentUuid,
    type: "assistant",
    sessionId,
    ...(timestamp !== undefined && { timestamp }),
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "thinking", thinking: "hm", signature: "sig" }],
    },
  };
}

/** Session ba00041e's Skill-in-a-parallel-group shape: three calls, the
 *  Skill result's tail (skill body, attachment) written before the last
 *  call's result; the skill body's timestamp precedes its result's, so only
 *  file order places it correctly. */
export function skillTailFixture(): {
  entries: (SessionEntry & { uuid: EntryId })[];
  next: SessionEntry & { uuid: EntryId };
} {
  const sessionId = newSessionId();
  const messageId = "msg_skill_group";
  const u1 = userEntry(null, sessionId);
  const callA = callEntry(u1.uuid, sessionId, messageId, "toolu_A", "T1");
  const callSkill = callEntry(
    callA.uuid,
    sessionId,
    messageId,
    "toolu_S",
    "T2",
  );
  const callC = callEntry(
    callSkill.uuid,
    sessionId,
    messageId,
    "toolu_C",
    "T3",
  );
  const resultA = resultEntry(callA, sessionId, "T4");
  const resultSkill = resultEntry(callSkill, sessionId, "T6");
  const skillBody: SessionEntry & { uuid: EntryId } = {
    ...userEntry(resultSkill.uuid, sessionId, "skill body"),
    isMeta: true,
    timestamp: "T5",
  };
  const attachment: SessionEntry & { uuid: EntryId } = {
    uuid: entryId(),
    parentUuid: skillBody.uuid,
    type: "attachment",
    sessionId,
    timestamp: "T7",
    attachment: { type: "command_permissions", allowedTools: [] },
  };
  const resultC = resultEntry(callC, sessionId, "T8");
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
    next: userEntry(resultC.uuid, sessionId),
  };
}
