import type { EntryId, NodeId, SessionId } from "./ids.ts";

/** `<n>-0000-0000-0000-<group>`: the number leads, so the 8 characters a
 *  view shows of an id are the number. */
const numberedUuid = (n: number, group: string): string =>
  `${String(n).padStart(8, "0")}-0000-0000-0000-${group}`;

/** A readable test entry id: `<n>-0000-0000-0000-000000000000`. */
export const entryIdN = (n: number): EntryId =>
  numberedUuid(n, "000000000000") as EntryId;

/** A readable test session id: `<n>-0000-0000-0000-000000000002`, never
 *  the text of an `entryIdN`, so a session's start node cannot collide
 *  with an entry. */
export const sessionIdN = (n: number): SessionId =>
  numberedUuid(n, "000000000002") as SessionId;

/** The node id of the hub's event about the message `entryIdN(n)`:
 *  `<n>-0000-0000-0000-000000000001`, never an `entryIdN`. */
export const nodeIdN = (n: number): NodeId =>
  numberedUuid(n, "000000000001") as NodeId;

/** Brands an entry id a test spells out, for a test that reads the id's
 *  text: a prefix, a letter's case, the characters a view shows. Any
 *  other test takes `entryIdN`. */
export const testEntryId = (text: string): EntryId => text as EntryId;

/** Brands a session id a test spells out; see `testEntryId`. */
export const testSessionId = (text: string): SessionId => text as SessionId;
