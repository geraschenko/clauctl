/**
 * The tree vocabulary and pure tree operations: ref/node types shared by
 * the relink rules (relink.ts), tree construction (build-tree.ts), and
 * every consumer of get-entries output. Construction stays in
 * build-tree.ts — it needs the relink machinery; the bare parent-relation
 * primitives live in parent-map.ts.
 */

import {
  isUuidPrefix,
  parseEntryId,
  resolveEntryIdPrefix,
  type EntryId,
} from "../ids.ts";
import type { SessionEntry } from "../session/file.ts";
import type { ParentMap, TreeNodeStr } from "./parent-map.ts";

export type { ParentMap, TreeNodeStr };

/** Identifies one tree occurrence: a raw node (viaBoundary absent) or a
 *  boundary-substructure relinked node (viaBoundary = the boundary's
 *  uuid). */
export interface TreeNodeRef {
  entryId: EntryId;
  viaBoundary?: EntryId;
}

/** The tree as its parent relation: child occurrence id → parent occurrence
 *  id (null = root). Both sides are TreeNodeStr so edges stay in one id
 *  space and the map composes with itself (`id = map.get(id)` walks up).
 *  Iteration order = materialization order: raw entries at file position,
 *  relinked occurrences at their boundary's file position. Deliberately
 *  flat: a nested node type nests one JSON level per entry on a
 *  mostly-linear session, and JSON.stringify overflows the call stack near
 *  depth ~5000. ParentMap and TreeNodeStr are defined in parent-map.ts and
 *  re-exported above so tree consumers need only this module. */

/** "<uuid>" or "<uuid>@<viaBoundary>" ("@" cannot appear in a uuid). */
export function formatTreeNodeRef(ref: TreeNodeRef): TreeNodeStr {
  return ref.viaBoundary === undefined
    ? ref.entryId
    : `${ref.entryId}@${ref.viaBoundary}`;
}

/** Inverse of formatTreeNodeRef; throws on malformed input. */
export function parseTreeNodeRef(text: TreeNodeStr): TreeNodeRef {
  const [uuidText, viaBoundaryText, ...rest] = text.split("@");
  const entryId = uuidText === undefined ? undefined : parseEntryId(uuidText);
  const viaBoundary =
    viaBoundaryText === undefined ? undefined : parseEntryId(viaBoundaryText);
  if (
    rest.length > 0 ||
    entryId === undefined ||
    (viaBoundaryText !== undefined && viaBoundary === undefined)
  ) {
    throw new Error(
      `expected "<uuid>" or "<uuid>@<boundary-uuid>", got ${JSON.stringify(text)}`,
    );
  }
  return {
    entryId,
    ...(viaBoundary !== undefined && { viaBoundary }),
  };
}

/** parseTreeNodeRef where each "@"-separated half may also be a unique
 *  prefix of a session entry uuid; full uuids pass through unresolved (and
 *  unchecked — the daemon keeps membership validation). Throws on malformed
 *  input like parseTreeNodeRef, and on unresolvable prefixes like
 *  resolveEntryIdPrefix. */
export function resolveTreeNodeRef(
  text: string,
  entryIds: ReadonlySet<EntryId>,
): TreeNodeRef {
  const [uuid, viaBoundary, ...rest] = text.split("@");
  if (
    rest.length > 0 ||
    uuid === undefined ||
    !isUuidPrefix(uuid) ||
    (viaBoundary !== undefined && !isUuidPrefix(viaBoundary))
  ) {
    throw new Error(
      `expected "<uuid>" or "<uuid>@<boundary-uuid>" (unique prefixes ` +
        `accepted), got ${JSON.stringify(text)}`,
    );
  }
  const resolve = (half: string): EntryId =>
    parseEntryId(half) ?? resolveEntryIdPrefix(half, entryIds);
  return {
    entryId: resolve(uuid),
    ...(viaBoundary !== undefined && { viaBoundary: resolve(viaBoundary) }),
  };
}

/** Structural equality (entryId + viaBoundary); undefined equals undefined.
 *  Needed because refs are produced independently (the state fold,
 *  set-context, the session trees, wire deserialization), so `===` reference
 *  equality never holds between them. */
export function treeNodeRefsEqual(
  a: TreeNodeRef | undefined,
  b: TreeNodeRef | undefined,
): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.entryId === b.entryId && a.viaBoundary === b.viaBoundary;
}

/** Root-first path to the leaf occurrence; [] when leaf is null or absent
 *  from the tree. Iterative parent walk (no recursion). Throws on a parent
 *  cycle or an occurrence whose uuid is missing from byEntryId — both are
 *  corruption, impossible from buildTree + entriesById over the same
 *  entries. */
export function pathToLeaf(
  parentMap: ParentMap,
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
  leaf: TreeNodeRef | null,
): TreeNodeRef[] {
  if (leaf === null || !parentMap.has(formatTreeNodeRef(leaf))) {
    return [];
  }
  const path: TreeNodeRef[] = [];
  const seen = new Set<TreeNodeStr>();
  let current: TreeNodeStr | null = formatTreeNodeRef(leaf);
  while (current !== null) {
    if (seen.has(current)) {
      throw new Error(`pathToLeaf revisited ${current} — parent cycle`);
    }
    seen.add(current);
    // A recorded parent always names a tree occurrence (buildTree falls
    // back to root otherwise), so mid-walk absence is corruption.
    const parent: TreeNodeStr | null | undefined = parentMap.get(current);
    if (parent === undefined) {
      throw new Error(`pathToLeaf: parent ${current} names no tree occurrence`);
    }
    const ref = parseTreeNodeRef(current);
    if (!byEntryId.has(ref.entryId)) {
      throw new Error(`pathToLeaf: no entry for uuid ${ref.entryId}`);
    }
    path.push(ref);
    current = parent;
  }
  path.reverse();
  return path;
}
