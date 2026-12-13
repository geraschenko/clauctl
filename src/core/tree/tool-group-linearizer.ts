/**
 * A parallel tool group as the rolling builders see it: the assistant
 * entries sharing one API message id, the results answering their tool
 * calls and the tail entries (isTailEntry) hanging off group rows, in file
 * order, each row the context parent of the next. The
 * loader recovers the same rows around an on-chain assistant
 * (expandParallelToolGroups) and judges dead calls within them
 * (sanitizeForResume); this class holds both judgements.
 */

import type { EntryId } from "../ids.ts";
import type { UuidEntry } from "../session/file.ts";
import {
  apiMessageIdOf,
  isTailEntry,
  isThinkingOnlyEntry,
  isToolCallEntry,
  toolCallIdsOf,
  toolResultIdsOf,
} from "../session/entry-predicates.ts";

export class ToolGroupLinearizer {
  private readonly apiMessageId: string | undefined;
  private lastRow: EntryId;
  private readonly rows = new Set<EntryId>();
  private readonly refusalRows = new Set<EntryId>();
  /** Tool call id → uuid of the entry that made the call, until answered. */
  private readonly awaitingResult = new Map<string, EntryId>();
  private readonly thinkingOnly: EntryId[] = [];
  /** The group has presentable content: an assistant member that is
   *  neither thinking-only nor a dead call, or an answered call. */
  private hasSurvivor = false;
  private acceptsRows = true;

  /** Starts the group at its first row, an assistant entry. */
  constructor(entry: UuidEntry) {
    this.apiMessageId = apiMessageIdOf(entry);
    this.lastRow = entry.uuid;
    this.rows.add(entry.uuid);
    this.admit(entry);
  }

  /** Appends `entry` when it is the group's next row — a same-id
   *  assistant (id-less assistants are each their own group), a result
   *  answering one of its calls, a tail entry under a group row, or a
   *  refusal row — and returns the row it parents onto, with whether the
   *  row is display-only (docs/session-views.md); undefined when the entry
   *  ends the group's rows instead, after which every push returns
   *  undefined. Whether the group is then dead or still the session's
   *  healable last response is the caller's judgement (opensTurn). */
  push(
    entry: UuidEntry,
  ): { predecessor: EntryId; displayOnly: boolean } | undefined {
    if (!this.acceptsRows) {
      return undefined;
    }
    const displayOnly = this.isRefusalRow(entry);
    if (displayOnly) {
      this.refusalRows.add(entry.uuid);
    } else if (isTailEntry(entry)) {
      if (entry.parentUuid == null || !this.rows.has(entry.parentUuid)) {
        this.acceptsRows = false;
        return undefined;
      }
    } else {
      const continues =
        entry.type === "assistant"
          ? this.apiMessageId !== undefined &&
            apiMessageIdOf(entry) === this.apiMessageId
          : toolResultIdsOf(entry).some((callId) =>
              this.awaitingResult.has(callId),
            );
      if (!continues) {
        this.acceptsRows = false;
        return undefined;
      }
      this.admit(entry);
    }
    this.rows.add(entry.uuid);
    const predecessorId = this.lastRow;
    this.lastRow = entry.uuid;
    return { predecessor: predecessorId, displayOnly };
  }

  /** A `model_refusal_no_fallback` system entry under a group row, or the
   *  API-error assistant under it: written before the call's result, seen
   *  by the user, never by the assistant (the loader drops the branch;
   *  sdk test "refusal branch under a call…"). */
  private isRefusalRow(entry: UuidEntry): boolean {
    if (entry.parentUuid == null) {
      return false;
    }
    return entry.subtype === "model_refusal_no_fallback"
      ? this.rows.has(entry.parentUuid)
      : entry.type === "assistant" && this.refusalRows.has(entry.parentUuid);
  }

  private admit(entry: UuidEntry): void {
    if (entry.type === "assistant") {
      if (isToolCallEntry(entry)) {
        for (const callId of toolCallIdsOf(entry)) {
          this.awaitingResult.set(callId, entry.uuid);
        }
      } else if (isThinkingOnlyEntry(entry)) {
        this.thinkingOnly.push(entry.uuid);
      } else {
        this.hasSurvivor = true;
      }
    } else {
      for (const callId of toolResultIdsOf(entry)) {
        if (this.awaitingResult.delete(callId)) {
          this.hasSurvivor = true;
        }
      }
    }
  }

  /** Whether a call still awaits its result. */
  awaitingResults(): boolean {
    return this.awaitingResult.size > 0;
  }

  /** Uuids the resume sanitizer drops once the group is judged: its
   *  unanswered call entries — unless `healed`, the group being the file's
   *  last response with no turn opener after it (an interrupted turn,
   *  p20-kill0 and p20-kill1), whose calls the CLI heals with synthetic
   *  error results instead — and thinking-only members when nothing
   *  survives. */
  excludedAtEnd(healed: boolean): EntryId[] {
    return [
      ...(healed ? [] : this.awaitingResult.values()),
      ...(this.hasSurvivor ? [] : this.thinkingOnly),
    ];
  }
}
