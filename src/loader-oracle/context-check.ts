/**
 * Verification of success criterion 1 in docs/specs/context-tree.md
 * (contextAt presents the same context as loadedContext at every settled
 * prefix of a session file) and of ContextTree.leaf at the whole file
 * (docs/specs/get-context.md). Shared by context-check.test.ts,
 * scripts/check-context-at.ts and tests/sdk/resumable-session.ts.
 */

import type { EntryId } from "../core/ids.ts";
import {
  entriesById,
  hasUuid,
  type SessionEntry,
} from "../core/session/file.ts";
import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
import { loadedContext } from "./loaded-context.ts";
import { compactBoundaryOf } from "../core/tree/relink.ts";
import { opensTurn } from "../core/session/entry-predicates.ts";
import { ToolGroupLinearizer } from "../core/tree/tool-group-linearizer.ts";
import { formatTreeNodeRef, parseTreeNodeRef } from "../core/tree/nodes.ts";

/** Lengths of the settled prefixes of `entries`: nothing in the prefix
 *  awaits a later entry — no tool call awaits its result (a group's calls
 *  stop waiting when a later response or turn opener follows it; the
 *  loader judges them dead from then on) and no boundary awaits its
 *  anchor. Elsewhere the prefix is a
 *  mid-write state whose loaded context legitimately differs from the
 *  whole file's. */
export function* settledPrefixLengths(
  entries: SessionEntry[],
): Generator<number> {
  const pendingAnchors = new Set<EntryId>();
  let toolGroupLinearizer: ToolGroupLinearizer | undefined;
  for (const [index, entry] of entries.entries()) {
    if (hasUuid(entry)) {
      pendingAnchors.delete(entry.uuid);
      if (
        toolGroupLinearizer?.push(entry) === undefined &&
        (entry.type === "assistant" || opensTurn(entry))
      ) {
        toolGroupLinearizer =
          entry.type === "assistant"
            ? new ToolGroupLinearizer(entry)
            : undefined;
      }
      if (entry.subtype === "compact_boundary") {
        // An anchor other than the boundary itself is the up_to summary,
        // written right after it. Do not replace this with a seen-set: the
        // CLI re-persists boundary + summary pairs, and at the second copy
        // of the boundary its anchor has already been seen, which would
        // leave the prefix ending at that boundary wrongly settled.
        const anchorUuid =
          compactBoundaryOf(entry).preservedMessages.anchorUuid;
        if (anchorUuid !== entry.uuid) {
          pendingAnchors.add(anchorUuid);
        }
      }
    }
    if (
      !(toolGroupLinearizer?.awaitingResults() ?? false) &&
      pendingAnchors.size === 0
    ) {
      yield index + 1;
    }
  }
}

export interface ContextMismatch {
  prefixLength: number;
  expected: string[];
  actual: string[];
}

/** `context` as the request builder presents it, up to tool_result block
 *  order: same-id assistant entries reassemble into one API message and
 *  their results merge into one user message, so within a group only the
 *  call order is observable. The loader orders a group's results by the
 *  tip (docs/specs/context-tree.md, Edge cases); the tree does not. */
function presentedOrder(
  context: string[],
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
): string[] {
  const presented: string[] = [];
  let toolGroupLinearizer: ToolGroupLinearizer | undefined;
  let groupResults: string[] = [];
  const flushResults = (): void => {
    presented.push(...groupResults.sort());
    groupResults = [];
  };
  for (const id of context) {
    const entry = byEntryId.get(parseTreeNodeRef(id).entryId)!;
    if (!hasUuid(entry)) {
      throw new Error(`presentedOrder: ${id} names no uuid entry`);
    }
    if (toolGroupLinearizer?.push(entry) !== undefined) {
      (entry.type === "assistant" ? presented : groupResults).push(id);
      continue;
    }
    flushResults();
    toolGroupLinearizer =
      entry.type === "assistant" ? new ToolGroupLinearizer(entry) : undefined;
    presented.push(id);
  }
  flushResults();
  return presented;
}

/** Every settled prefix where contextAt at the loader's tip presents a
 *  different context than loadedContext, with the number of prefixes
 *  compared. A prefix whose loaded context is empty (it ends at a wipe
 *  boundary, or holds no user/assistant entry yet) has no tip to query and
 *  is not counted. */
export function contextAtMismatches(entries: SessionEntry[]): {
  checked: number;
  mismatches: ContextMismatch[];
} {
  const byEntryId = entriesById(entries);
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    byEntryId,
  );
  let checked = 0;
  const mismatches: ContextMismatch[] = [];
  for (const prefixLength of settledPrefixLengths(entries)) {
    const expected = loadedContext(
      entries.slice(0, prefixLength),
      () => {},
    ).map(formatTreeNodeRef);
    const tip = expected.at(-1);
    if (tip === undefined) {
      continue;
    }
    checked++;
    const actual = contextTree
      .contextAt(parseTreeNodeRef(tip))
      .map(formatTreeNodeRef);
    if (!presentsAlike(actual, expected, byEntryId)) {
      mismatches.push({ prefixLength, expected, actual });
    }
  }
  return { checked, mismatches };
}

/** The whole file's `contextAt(leaf)` against loadedContext, as the
 *  {expected, actual} pair when they present different contexts.
 *  Whole-file only: the leaf is a property of one materialization walk,
 *  so checking it per settled prefix would rebuild the tree per prefix.
 *  Once the tree is built incrementally (the tail -f model) the leaf
 *  should be checked at every prefix, against the mitmproxy-captured
 *  request as ground truth rather than the loader model. */
export function leafContextMismatch(
  entries: SessionEntry[],
): Pick<ContextMismatch, "expected" | "actual"> | undefined {
  const byEntryId = entriesById(entries);
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    byEntryId,
  );
  const leafContext =
    contextTree.leaf === null ? [] : contextTree.contextAt(contextTree.leaf);
  // The loader's leaf is a user or assistant row, so a file without one
  // loads nothing, while the tree's leaf is then a system or attachment row.
  const actual = (
    leafContext.some((ref) => {
      const type = byEntryId.get(ref.entryId)?.type;
      return type === "user" || type === "assistant";
    })
      ? leafContext
      : []
  ).map(formatTreeNodeRef);
  const expected = loadedContext(entries, () => {}).map(formatTreeNodeRef);
  return presentsAlike(actual, expected, byEntryId)
    ? undefined
    : { expected, actual };
}

function presentsAlike(
  actual: string[],
  expected: string[],
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
): boolean {
  const expectedPresented = presentedOrder(expected, byEntryId);
  const actualPresented = presentedOrder(actual, byEntryId);
  return (
    actualPresented.length === expectedPresented.length &&
    actualPresented.every((id, index) => id === expectedPresented[index])
  );
}
