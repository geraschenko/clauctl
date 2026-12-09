/**
 * Synthetic session files for sdk tests that resume one: a prompt and an
 * assistant reply, then the test's entries, chained and stamped with the
 * session-wide fields the CLI expects.
 */

import { newEntryId, newSessionId, type EntryId } from "../../src/core/ids.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SessionEntry } from "../../src/core/session/file.ts";

export const HAIKU = "claude-haiku-4-5-20251001";
const FIXTURE_VERSION = "2.1.337";

export /** A fixture entry before chaining: the helper supplies parentUuid,
 *  timestamp, the session-wide fields and, unless preset, the uuid.
 *  `parentIndex` (into the whole fixture, the two prefix entries included)
 *  branches off the linear chain; null makes the entry a root. */
type FixtureEntry = Omit<SessionEntry, "uuid" | "parentUuid" | "timestamp"> & {
  uuid?: EntryId;
  parentIndex?: number | null;
};

export function assistantReply(
  content: unknown[],
  model: string,
  id = "msg_fixture_reply",
): FixtureEntry {
  return {
    type: "assistant",
    message: {
      model,
      id,
      type: "message",
      role: "assistant",
      content,
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 5,
      },
    },
    requestId: `req_${id}`,
  };
}

export function toolCall(
  id: string,
  name: string,
  messageId: string,
): FixtureEntry {
  return assistantReply(
    [{ type: "tool_use", id, name, input: {} }],
    HAIKU,
    messageId,
  );
}

export function toolResult(id: string, parentIndex?: number): FixtureEntry {
  return {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: `ok ${id}` }],
    },
    ...(parentIndex === undefined ? {} : { parentIndex }),
  };
}

export function writeFixture(
  cwd: string,
  tail: FixtureEntry[],
  model: string,
): string {
  const sessionId = newSessionId();
  const common = {
    isSidechain: false,
    userType: "external",
    entrypoint: "sdk-ts",
    cwd,
    sessionId,
    version: FIXTURE_VERSION,
    gitBranch: "HEAD",
  };
  const fixture: FixtureEntry[] = [
    {
      type: "user",
      message: { role: "user", content: "Reply with exactly the word alpha." },
      permissionMode: "dontAsk",
      promptSource: "sdk",
    },
    assistantReply([{ type: "text", text: "alpha" }], model),
    ...tail,
  ];
  const entryIds: EntryId[] = [];
  const entries = fixture.map(
    ({ parentIndex, uuid: presetEntryId, ...entry }, index): SessionEntry => {
      const entryId = presetEntryId ?? newEntryId();
      const chained = {
        parentUuid:
          parentIndex === undefined
            ? (entryIds.at(-1) ?? null)
            : parentIndex === null
              ? null
              : entryIds[parentIndex]!,
        ...common,
        ...entry,
        uuid: entryId,
        timestamp: `2026-09-26T10:00:${String(index).padStart(2, "0")}.000Z`,
      };
      entryIds.push(entryId);
      return chained;
    },
  );
  const file = path.join(os.tmpdir(), `api-context-fixture-${sessionId}.jsonl`);
  fs.writeFileSync(
    file,
    entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
  );
  return file;
}
