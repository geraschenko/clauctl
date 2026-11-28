/**
 * The file-wide index of API exchanges: which assistant entries share an
 * API message id, and which tool_result entries answer each call entry.
 */

import type { EntryId } from "../ids.ts";
import {
  apiMessageIdOf,
  isToolResultEntry,
} from "../session/entry-predicates.ts";
import type { SessionEntry } from "../session/file.ts";

/** Which entries make up one API exchange, indexed over a whole file: all
 *  assistant entries per API message.id, and the tool_result user children
 *  per call entry. Stage-3 expansion (src/loader-oracle/loaded-context.ts)
 *  and set-context's preserved-uuids normalization build it from the same
 *  code. Values are uuids: byEntryId stays the single store of entry
 *  payloads, and both consumers already hold it. First occurrence wins on
 *  a duplicated uuid, matching buildTree; uuid-less entries contribute
 *  nothing. */
export interface ApiMessageIndex {
  entriesByApiMessageId: Map<string, EntryId[]>;
  /** Result entry uuids per CALL ENTRY uuid (each result's parentUuid) —
   *  not per toolu_… tool call id. */
  resultsByCallEntryId: Map<EntryId, EntryId[]>;
}

export function appendToIndex<K>(
  map: Map<K, EntryId[]>,
  key: K,
  entryId: EntryId,
): void {
  const group = map.get(key);
  if (group === undefined) {
    map.set(key, [entryId]);
  } else {
    group.push(entryId);
  }
}

export function apiMessageIndex(entries: SessionEntry[]): ApiMessageIndex {
  const entriesByApiMessageId = new Map<string, EntryId[]>();
  const resultsByCallEntryId = new Map<EntryId, EntryId[]>();
  const seenEntryIds = new Set<EntryId>();
  for (const entry of entries) {
    if (entry.uuid === undefined || seenEntryIds.has(entry.uuid)) {
      continue;
    }
    seenEntryIds.add(entry.uuid);
    if (entry.type === "assistant") {
      const apiMessageId = apiMessageIdOf(entry);
      if (apiMessageId !== undefined) {
        appendToIndex(entriesByApiMessageId, apiMessageId, entry.uuid);
      }
    } else if (entry.parentUuid != null && isToolResultEntry(entry)) {
      appendToIndex(resultsByCallEntryId, entry.parentUuid, entry.uuid);
    }
  }
  return { entriesByApiMessageId, resultsByCallEntryId };
}
