/** The id types (one brand per role a uuid plays), and session-entry uuid
 *  validation, prefix resolution, and display, shared by every consumer
 *  that tests, resolves, or renders uuids. */

import { randomUUID, type UUID } from "node:crypto";
import { UsageError } from "./generated/util.ts";

declare const nodeIdBrand: unique symbol;
declare const entryIdBrand: unique symbol;
declare const sessionIdBrand: unique symbol;

/** The id of a stream-merge node (docs/stream-merging.md). The id the
 *  daemon stamps on an event is one: it is the event's node when its
 *  payload names none. */
export type NodeId = UUID & { readonly [nodeIdBrand]: true };

/** The id of a session entry, which is also the id of the SDK message the
 *  entry records. Every entry id is a merge node id, so it is accepted
 *  wherever a `NodeId` is. */
export type EntryId = NodeId & { readonly [entryIdBrand]: true };

/** The id of a session: the name of its file. It is a merge node only
 *  through `sessionStartNodeId`. */
export type SessionId = UUID & { readonly [sessionIdBrand]: true };

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The brands exist only at compile time, so branding a value is a cast.
// The functions below are the only product code that casts a value to a
// brand. Ids inside a message from the daemon are not branded one by one:
// the protocol client casts each parsed line to its message type
// (src/core/protocol-client/protocol-client.ts), trusting the daemon.

export function parseEntryId(text: string): EntryId | undefined {
  return UUID_PATTERN.test(text) ? (text as EntryId) : undefined;
}

export function parseSessionId(text: string): SessionId | undefined {
  return UUID_PATTERN.test(text) ? (text as SessionId) : undefined;
}

/** Brands a uuid that Claude Code produced as an entry id: an SDK
 *  message's or session entry's own `uuid`, or one that either names. It
 *  does not validate, where `parseEntryId` validates text from elsewhere. */
export function asEntryId(uuid: UUID): EntryId;
export function asEntryId(uuid: UUID | undefined): EntryId | undefined;
export function asEntryId(uuid: UUID | undefined): EntryId | undefined {
  return uuid as EntryId | undefined;
}

/** Brands a session id that Claude Code produced (a message's
 *  `session_id`, an entry's `sessionId`). It does not validate. */
export function asSessionId(sessionId: string): SessionId;
export function asSessionId(
  sessionId: string | undefined,
): SessionId | undefined;
export function asSessionId(
  sessionId: string | undefined,
): SessionId | undefined {
  return sessionId as SessionId | undefined;
}

/** The merge node a session's start is observed under on both streams
 *  (`querySessionChanged`, `sessionFileChanged`): the session's id. It is
 *  the only way a session id becomes a node id. */
export function sessionStartNodeId(sessionId: SessionId): NodeId {
  return sessionId as UUID as NodeId;
}

/** The keys of a record keyed by session id (`Object.keys` returns
 *  `string[]`). */
export function sessionIdKeys(
  sessions: Readonly<Record<SessionId, unknown>>,
): SessionId[] {
  return Object.keys(sessions) as SessionId[];
}

export function newNodeId(): NodeId {
  return randomUUID() as NodeId;
}

export function newEntryId(): EntryId {
  return randomUUID() as EntryId;
}

export function newSessionId(): SessionId {
  return randomUUID() as SessionId;
}

const UUID_TEMPLATE = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";

/** Whether input could begin a uuid: hex digits with dashes exactly at uuid
 *  positions, no longer than a full uuid. Rejects "" — an empty prefix
 *  matches everything. */
export function isUuidPrefix(input: string): boolean {
  if (input.length === 0 || input.length > UUID_TEMPLATE.length) {
    return false;
  }
  return [...input].every((char, index) =>
    UUID_TEMPLATE[index] === "-" ? char === "-" : /[0-9a-f]/i.test(char),
  );
}

export function parseUuidPrefixFlag(input: string): string {
  if (!isUuidPrefix(input)) {
    throw new UsageError(`invalid uuid or uuid prefix: ${input}`);
  }
  return input;
}

/**
 * Resolve an entry uuid given exactly or as a unique prefix — to a full uuid
 * from the session. An ambiguous prefix is an error listing the candidates,
 * never a guess. Matching is case-insensitive (session uuids are lowercase
 * on disk). State-dependent failures are runtime errors, not usage errors,
 * mirroring resolveAgentId.
 */
export function resolveEntryIdPrefix(
  uuidPrefix: string,
  entryIds: ReadonlySet<EntryId>,
): EntryId {
  const normalized = uuidPrefix.toLowerCase();
  const matches = [...entryIds].filter((entryId) =>
    entryId.startsWith(normalized),
  );
  if (matches.length === 1) {
    return matches[0]!;
  }
  if (matches.length > 1) {
    throw new Error(
      `ambiguous entry uuid prefix '${uuidPrefix}', candidates:\n  ${matches.join("\n  ")}`,
    );
  }
  throw new Error(`no session entry uuid matches '${uuidPrefix}'`);
}

/** Every place a uuid is displayed goes through here, truncating to the
 *  8-character prefix that resolveEntryIdPrefix accepts back. Deliberate
 *  exception: `[cursor: …]` lines keep the full uuid — they exist for
 *  lossless copy-paste, and the full value is the fallback when 8 leading
 *  characters collide. */
export function displayUuid(uuid: string): string {
  return uuid.slice(0, 8);
}
