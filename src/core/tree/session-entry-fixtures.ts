/**
 * Session-file entry builders and shared fixtures for the tree tests and
 * the loader-oracle tests (src/loader-oracle/). Test-only: depcruise
 * restricts importers to *.test.ts files.
 */

import { randomUUID, type UUID } from "node:crypto";
import type { SessionEntry } from "../session/file.ts";

const uuid = (): UUID => randomUUID();

export function userEntry(
  parentUuid: UUID | null,
  sessionId: UUID,
  text = "hi",
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
    parentUuid,
    type: "user",
    sessionId,
    message: { role: "user", content: text },
  };
}

export function assistantEntry(
  parentUuid: UUID | null,
  sessionId: UUID,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
    parentUuid,
    type: "assistant",
    sessionId,
    message: {
      role: "assistant",
      id: `msg_${randomUUID().slice(0, 8)}`,
      content: [{ type: "text", text: "ok" }],
    },
  };
}

export function boundaryEntry(params: {
  sessionId: UUID;
  uuids: UUID[];
  anchor: "own" | UUID;
  logicalParentUuid?: UUID;
}): SessionEntry & { uuid: UUID } {
  const boundaryUuid = uuid();
  return {
    uuid: boundaryUuid,
    parentUuid: null,
    logicalParentUuid: params.logicalParentUuid ?? null,
    type: "system",
    subtype: "compact_boundary",
    sessionId: params.sessionId,
    compactMetadata: {
      trigger: "manual",
      preservedMessages: {
        anchorUuid: params.anchor === "own" ? boundaryUuid : params.anchor,
        uuids: params.uuids,
        allUuids: params.uuids,
      },
    },
  };
}

/** A non-boundary system entry. */
export function systemEntry(
  parentUuid: UUID | null,
  sessionId: UUID,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
    parentUuid,
    type: "system",
    subtype: "turn_duration",
    sessionId,
  };
}

/** A boundary carrying no modeled metadata (no preservedMessages). */
export function bareBoundaryEntry(
  sessionId: UUID,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
    parentUuid: null,
    logicalParentUuid: null,
    type: "system",
    subtype: "compact_boundary",
    sessionId,
    compactMetadata: { trigger: "auto" },
  };
}

export function summaryEntry(
  boundaryUuid: UUID,
  sessionId: UUID,
  presetUuid?: UUID,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: presetUuid ?? uuid(),
    parentUuid: boundaryUuid,
    type: "user",
    sessionId,
    message: { role: "user", content: "summary text" },
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
  };
}

/** An assistant tool-call entry; parallel calls share apiMessageId. */
export function callEntry(
  parentUuid: UUID | null,
  sessionId: UUID,
  apiMessageId: string,
  callId: string,
  timestamp: string,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
    parentUuid,
    type: "assistant",
    sessionId,
    timestamp,
    message: {
      role: "assistant",
      id: apiMessageId,
      content: [{ type: "tool_use", id: callId, name: "Bash", input: {} }],
    },
  };
}

export function resultEntry(
  call: SessionEntry & { uuid: UUID },
  sessionId: UUID,
  timestamp: string,
): SessionEntry & { uuid: UUID } {
  const callId = (call.message as { content: { id: string }[] }).content[0]!.id;
  return {
    uuid: uuid(),
    parentUuid: call.uuid,
    type: "user",
    sessionId,
    timestamp,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: callId, content: "ok" }],
    },
  };
}

export function thinkingEntry(
  parentUuid: UUID | null,
  sessionId: UUID,
  apiMessageId: string,
  timestamp?: string,
): SessionEntry & { uuid: UUID } {
  return {
    uuid: uuid(),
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
  entries: (SessionEntry & { uuid: UUID })[];
  next: SessionEntry & { uuid: UUID };
} {
  const sid = uuid();
  const messageId = "msg_skill_group";
  const u1 = userEntry(null, sid);
  const callA = callEntry(u1.uuid, sid, messageId, "toolu_A", "T1");
  const callSkill = callEntry(callA.uuid, sid, messageId, "toolu_S", "T2");
  const callC = callEntry(callSkill.uuid, sid, messageId, "toolu_C", "T3");
  const resultA = resultEntry(callA, sid, "T4");
  const resultSkill = resultEntry(callSkill, sid, "T6");
  const skillBody: SessionEntry & { uuid: UUID } = {
    ...userEntry(resultSkill.uuid, sid, "skill body"),
    isMeta: true,
    timestamp: "T5",
  };
  const attachment: SessionEntry & { uuid: UUID } = {
    uuid: uuid(),
    parentUuid: skillBody.uuid,
    type: "attachment",
    sessionId: sid,
    timestamp: "T7",
    attachment: { type: "command_permissions", allowedTools: [] },
  };
  const resultC = resultEntry(callC, sid, "T8");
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
    next: userEntry(resultC.uuid, sid),
  };
}
