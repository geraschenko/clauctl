import type { EntryId, NodeId, SessionId } from "./ids.ts";

const numberedUuid = (prefix: string, n: number): string =>
  `${prefix}0000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

/** A readable test entry uuid: `00000000-0000-0000-0000-<n>`. */
export const entryIdN = (n: number): EntryId => numberedUuid("0", n) as EntryId;

/** A readable test session id: the same text as `entryIdN(n)`. */
export const sessionIdN = (n: number): SessionId =>
  numberedUuid("0", n) as SessionId;

/** The hub's event stamp for the message stamped `entryIdN(n)`:
 *  `10000000-0000-0000-0000-<n>`, never an `entryIdN`. */
export const stampN = (n: number): NodeId => numberedUuid("1", n) as NodeId;

/** Brands an entry uuid a test spells out. */
export const testEntryId = (text: string): EntryId => text as EntryId;

/** Brands a session id a test spells out. */
export const testSessionId = (text: string): SessionId => text as SessionId;
