/**
 * The session log follower (docs/specs/session-tracker.md, "Log follower")
 * and the canonical-filtering core shared by the daemon's tracker and the
 * finite reads (dormant tail, `format`).
 *
 * Canonical entries are the file's raw append sequence after FIRST-WINS uuid
 * deduplication: the first occurrence of a uuid supplies both position and
 * content (the CLI legitimately re-persists prior entries under the same
 * uuid, sometimes mutated — docs/derisk/cli-history-repersistence/
 * FINDINGS.md); uuid-less occurrences are always retained in position.
 */

import type { EntryId } from "../ids.ts";
import {
  followLines,
  type FollowEvent,
  type LineFollower,
} from "line-follower";
import {
  parseEntryLine,
  type MalformedLine,
  type ParsedEntry,
  type SessionEntry,
} from "./file.ts";

/** The stateful first-wins/`since` filter shared by canonicalizeEntries, the
 *  daemon's session tracker, and the `format` input pipeline, so canonical
 *  semantics cannot diverge.
 *  `leaf` advances on every first-occurrence uuid-bearing entry — including
 *  ones suppressed as pre-cursor — so once the cursor is consumed it equals
 *  the cursor itself, and thereafter tracks emitted entries. An entry whose
 *  `uuid` field is not a string has no stable cursor identity and is treated
 *  like a uuid-less occurrence. */
export class CanonicalEntryFilter {
  readonly seenEntryIds = new Set<EntryId>();
  private currentLeaf: EntryId | undefined;
  /** The `since` cursor, until its first occurrence is consumed. */
  private pendingCursor: EntryId | undefined;

  constructor(since?: EntryId) {
    this.pendingCursor = since;
  }

  get leaf(): EntryId | undefined {
    return this.currentLeaf;
  }

  get cursorPending(): boolean {
    return this.pendingCursor !== undefined;
  }

  /** The canonical entry to output, or undefined when suppressed (a
   *  duplicated uuid, or at/before the `since` cursor). */
  accept(entry: SessionEntry): SessionEntry | undefined {
    const entryId = typeof entry.uuid === "string" ? entry.uuid : undefined;
    if (entryId === undefined) {
      return this.pendingCursor === undefined ? entry : undefined;
    }
    if (this.seenEntryIds.has(entryId)) {
      return undefined;
    }
    this.seenEntryIds.add(entryId);
    this.currentLeaf = entryId;
    if (this.pendingCursor !== undefined) {
      if (entryId === this.pendingCursor) {
        this.pendingCursor = undefined;
      }
      return undefined;
    }
    return entry;
  }
}

/** A pending whenQuiet(): its window restarts on every read that yields
 *  bytes and settles when the window elapses or the follower closes. */
interface QuietWaiter {
  rearm: () => void;
  settle: () => void;
}

/** followLines over one existing session file plus clauctl's policy:
 *  delivers every parsed line synchronously inside the read (no first-wins
 *  filtering; that is the consumer's), reports a malformed line through
 *  `onMalformedLine` and skips it. Truncation, replacement, a follower error
 *  and an exception thrown by a callback are failures: recorded byte ranges
 *  would be stale, and restarting from byte zero would duplicate uuid-less
 *  entries and conceal data loss (the CLI only appends). */
export class SessionLogFollower {
  private readonly filePath: string;
  private readonly onEntry: (parsed: ParsedEntry) => void;
  private readonly onMalformedLine: (line: MalformedLine) => void;
  private readonly onFailure: (error: Error) => void;
  private lineFollower: LineFollower | undefined;
  private readonly quietWaiters = new Set<QuietWaiter>();
  private readonly failureWaiters: ((error: Error) => void)[] = [];
  private followerFailure: Error | undefined;
  private closed = false;

  constructor(
    filePath: string,
    onEntry: (parsed: ParsedEntry) => void,
    onMalformedLine: (line: MalformedLine) => void,
    onFailure: (error: Error) => void,
  ) {
    this.filePath = filePath;
    this.onEntry = onEntry;
    this.onMalformedLine = onMalformedLine;
    this.onFailure = onFailure;
  }

  /** Why following stopped, when not a clean close(). */
  get failure(): Error | undefined {
    return this.followerFailure;
  }

  /** Read the initial extent (onEntry per line, synchronously) and start
   *  following. Throws on a missing/unreadable file, after closing. */
  start(): void {
    try {
      this.lineFollower = followLines(this.filePath, (event) =>
        this.onFollowEvent(event),
      );
      this.drain();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Consume everything visible right now, synchronously. Throws the
   *  failure (also reported via onFailure) that ended following during the
   *  call. No-op after close. */
  drain(): void {
    if (this.closed) {
      return;
    }
    this.lineFollower?.drain();
    if (this.followerFailure !== undefined) {
      throw this.followerFailure;
    }
  }

  /** Resolves once `quietMs` have passed with no new bytes (the first quiet
   *  window; a read that yields bytes restarts the window), or on close. */
  whenQuiet(quietMs: number): Promise<void> {
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const waiter: QuietWaiter = {
        rearm: () => {
          clearTimeout(timer);
          timer = setTimeout(waiter.settle, quietMs);
        },
        settle: () => {
          clearTimeout(timer);
          this.quietWaiters.delete(waiter);
          resolve();
        },
      };
      if (this.closed) {
        resolve();
        return;
      }
      this.quietWaiters.add(waiter);
      waiter.rearm();
    });
  }

  /** Resolves on failure (immediately if already failed); never on a clean
   *  close. */
  whenFailed(): Promise<Error> {
    if (this.followerFailure !== undefined) {
      return Promise.resolve(this.followerFailure);
    }
    return new Promise((resolve) => this.failureWaiters.push(resolve));
  }

  /** Release the watcher and file handle. Idempotent. */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.lineFollower?.close();
    for (const waiter of this.quietWaiters) {
      waiter.settle();
    }
  }

  /** A callback's exception becomes a failure here rather than escaping
   *  into followLines, which would make it an uncaught exception. */
  private onFollowEvent(event: FollowEvent): void {
    try {
      switch (event.kind) {
        case "line":
          parseEntryLine(event.line)?.match(this.onEntry, this.onMalformedLine);
          break;
        case "read":
          for (const waiter of this.quietWaiters) {
            waiter.rearm();
          }
          break;
        case "restart":
          this.fail(
            new Error(
              event.cause === "truncated"
                ? `${this.filePath} truncated below the consumed byte extent; a Claude session file only grows`
                : `${this.filePath} was replaced; a Claude session file only grows`,
            ),
          );
          break;
        case "failed":
          this.fail(event.error);
          break;
      }
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    if (this.closed) {
      return;
    }
    this.followerFailure =
      error instanceof Error ? error : new Error(String(error));
    this.close();
    for (const resolve of this.failureWaiters) {
      resolve(this.followerFailure);
    }
    this.failureWaiters.length = 0;
    this.onFailure(this.followerFailure);
  }
}

/** First-wins + `since` slicing over already-read raw entries; throws when
 *  `since` is absent (never "from the beginning"). The finite path for
 *  dormant agents: canonicalizeEntries(readSessionEntries(path), since). */
export function canonicalizeEntries(
  entries: readonly SessionEntry[],
  since?: EntryId,
): SessionEntry[] {
  const filter = new CanonicalEntryFilter(since);
  const canonical: SessionEntry[] = [];
  for (const entry of entries) {
    const accepted = filter.accept(entry);
    if (accepted !== undefined) {
      canonical.push(accepted);
    }
  }
  if (filter.cursorPending) {
    throw new Error(`since cursor ${since} does not match any entry`);
  }
  return canonical;
}
