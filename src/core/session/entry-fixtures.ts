/**
 * Session-file entries for tests that choose their uuids and texts (the
 * merge, the transcript, the tree renderers). Tests of the file's structure,
 * which chain fresh uuids, use src/core/tree/chained-entry-fixtures.ts.
 */

import type { EntryId } from "../ids.ts";
import type { SessionEntry } from "./file.ts";

/** A user entry with text that the CLI did not attribute to the human
 *  (command echo, isMeta expansion, task notification): origin-era writer,
 *  no `origin`. */
export function nonHumanUserEntry(
  entryId: EntryId,
  text: string,
  parentUuid: EntryId | null = null,
): SessionEntry {
  return {
    type: "user",
    uuid: entryId,
    parentUuid,
    version: "2.1.258",
    message: { role: "user", content: text },
  };
}

/** A prompt the human typed, as an origin-era CLI records it. */
export function userEntry(
  entryId: EntryId,
  text: string,
  parentUuid: EntryId | null = null,
): SessionEntry {
  return {
    ...nonHumanUserEntry(entryId, text, parentUuid),
    origin: { kind: "human" },
  };
}

/** A finished text reply, its API message id `msg-<uuid>`. `reported`
 *  sets the model that wrote it and the usage it reports, for tests that
 *  read them. */
export function assistantEntry(
  entryId: EntryId,
  text: string,
  parentUuid: EntryId | null = null,
  reported: { model?: string; usage?: Record<string, number> } = {},
): SessionEntry {
  return {
    type: "assistant",
    uuid: entryId,
    parentUuid,
    message: {
      role: "assistant",
      id: `msg-${entryId}`,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      usage: {},
      ...reported,
    },
  };
}

/** A manual compaction's boundary preserving nothing, anchored at itself. */
export function boundaryEntry(
  entryId: EntryId,
  logicalParentUuid: EntryId | null = null,
): SessionEntry {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid: entryId,
    parentUuid: null,
    logicalParentUuid,
    content: "Conversation compacted",
    isMeta: false,
    level: "info",
    compactMetadata: {
      trigger: "manual",
      preTokens: 100,
      preservedMessages: { anchorUuid: entryId, uuids: [], allUuids: [] },
    },
  };
}
