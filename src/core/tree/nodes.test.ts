import { testEntryId } from "../id-fixtures.ts";
import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { boundaryEntry, userEntry } from "../session/entry-fixtures.ts";
import { entriesById, type SessionEntry } from "../session/file.ts";
import { treeChildren } from "./parent-map.ts";
import {
  formatTreeNodeRef,
  parseTreeNodeRef,
  pathToLeaf,
  resolveTreeNodeRef,
  treeNodeRefsEqual,
  type ParentMap,
  type TreeNodeRef,
} from "./nodes.ts";

test("formatTreeNodeRef/parseTreeNodeRef round-trip", () => {
  const entryRef = { entryId: newEntryId() };
  const viaBoundaryRef = {
    entryId: newEntryId(),
    viaBoundary: newEntryId(),
  };
  assert.deepEqual(parseTreeNodeRef(formatTreeNodeRef(entryRef)), entryRef);
  assert.deepEqual(
    parseTreeNodeRef(formatTreeNodeRef(viaBoundaryRef)),
    viaBoundaryRef,
  );
  assert.equal(formatTreeNodeRef(entryRef), entryRef.entryId);
  assert.equal(
    formatTreeNodeRef(viaBoundaryRef),
    `${viaBoundaryRef.entryId}@${viaBoundaryRef.viaBoundary}`,
  );
});

test("parseTreeNodeRef rejects malformed input", () => {
  const goodId = newEntryId();
  for (const bad of [
    "",
    "not-a-uuid",
    `${goodId}@`,
    `@${goodId}`,
    `${goodId}@not-a-uuid`,
    `${goodId}@${goodId}@${goodId}`,
    `${goodId} `,
  ]) {
    assert.throws(() => parseTreeNodeRef(bad), /expected "<uuid>"/);
  }
});

test("resolveTreeNodeRef resolves prefixes per half, passes full uuids through", () => {
  const targetId = testEntryId("aaaaaaaa-0000-4000-8000-000000000001");
  const boundaryId = testEntryId("bbbbbbbb-0000-4000-8000-000000000002");
  const entryIds = new Set([targetId, boundaryId]);
  assert.deepEqual(resolveTreeNodeRef("aa", entryIds), { entryId: targetId });
  assert.deepEqual(resolveTreeNodeRef("aa@bb", entryIds), {
    entryId: targetId,
    viaBoundary: boundaryId,
  });
  assert.deepEqual(resolveTreeNodeRef(`${targetId}@bb`, entryIds), {
    entryId: targetId,
    viaBoundary: boundaryId,
  });
  // A full uuid is never checked against the session (the daemon keeps
  // membership validation).
  const absentId = testEntryId("cccccccc-0000-4000-8000-000000000003");
  assert.deepEqual(resolveTreeNodeRef(absentId, entryIds), {
    entryId: absentId,
  });
  assert.throws(
    () => resolveTreeNodeRef("dd", entryIds),
    /no session entry uuid matches 'dd'/,
  );
  for (const bad of ["", "aa@", "@bb", "aa@bb@cc", "zz"]) {
    assert.throws(() => resolveTreeNodeRef(bad, entryIds), /expected "<uuid>"/);
  }
});

test("treeNodeRefsEqual is structural", () => {
  const firstEntryId = newEntryId();
  const secondEntryId = newEntryId();
  assert.ok(
    treeNodeRefsEqual({ entryId: firstEntryId }, { entryId: firstEntryId }),
  );
  assert.ok(
    treeNodeRefsEqual(
      { entryId: firstEntryId, viaBoundary: secondEntryId },
      { entryId: firstEntryId, viaBoundary: secondEntryId },
    ),
  );
  assert.ok(
    !treeNodeRefsEqual(
      { entryId: firstEntryId },
      { entryId: firstEntryId, viaBoundary: secondEntryId },
    ),
  );
  assert.ok(
    !treeNodeRefsEqual({ entryId: firstEntryId }, { entryId: secondEntryId }),
  );
  assert.ok(treeNodeRefsEqual(undefined, undefined));
  assert.ok(!treeNodeRefsEqual({ entryId: firstEntryId }, undefined));
});

/** A hand-built parent map from (ref, parent) pairs, keyed like buildTree. */
function treeOf(
  nodes: { ref: TreeNodeRef; parent: TreeNodeRef | null }[],
): ParentMap {
  return new Map(
    nodes.map(({ ref, parent }) => [
      formatTreeNodeRef(ref),
      parent === null ? null : formatTreeNodeRef(parent),
    ]),
  );
}

test("pathToLeaf: root-first path, null leaf, absent leaf", () => {
  const rootEntry: SessionEntry = { uuid: newEntryId(), type: "user" };
  const childEntry: SessionEntry = { uuid: newEntryId(), type: "assistant" };
  const otherEntry: SessionEntry = { uuid: newEntryId(), type: "assistant" };
  const root: TreeNodeRef = { entryId: rootEntry.uuid! };
  const child: TreeNodeRef = { entryId: childEntry.uuid! };
  const tree = treeOf([
    { ref: root, parent: null },
    { ref: { entryId: otherEntry.uuid! }, parent: root },
    { ref: child, parent: root },
  ]);
  const byEntryId = entriesById([rootEntry, childEntry, otherEntry]);
  assert.deepEqual(pathToLeaf(tree, byEntryId, child), [root, child]);
  assert.deepEqual(pathToLeaf(tree, byEntryId, null), []);
  assert.deepEqual(pathToLeaf(tree, byEntryId, { entryId: newEntryId() }), []);
});

test("pathToLeaf distinguishes occurrences by viaBoundary", () => {
  const entry = userEntry();
  const boundary = boundaryEntry();
  const entryRef: TreeNodeRef = { entryId: entry.uuid };
  const boundaryRef: TreeNodeRef = { entryId: boundary.uuid };
  const viaBoundaryRef: TreeNodeRef = {
    entryId: entry.uuid,
    viaBoundary: boundary.uuid,
  };
  const tree = treeOf([
    { ref: entryRef, parent: null },
    { ref: boundaryRef, parent: entryRef },
    { ref: viaBoundaryRef, parent: boundaryRef },
  ]);
  const byEntryId = entriesById([entry, boundary]);

  // The entry's own ref stops at its first occurrence; the ref via the
  // boundary walks into the substructure.
  assert.deepEqual(pathToLeaf(tree, byEntryId, entryRef), [entryRef]);
  assert.deepEqual(pathToLeaf(tree, byEntryId, viaBoundaryRef), [
    entryRef,
    boundaryRef,
    viaBoundaryRef,
  ]);
});

test("pathToLeaf throws on a parent cycle and on a missing entry", () => {
  const firstRef: TreeNodeRef = { entryId: newEntryId() };
  const secondRef: TreeNodeRef = { entryId: newEntryId() };
  const cyclic = treeOf([
    { ref: firstRef, parent: secondRef },
    { ref: secondRef, parent: firstRef },
  ]);
  const byEntryId = entriesById([
    { uuid: firstRef.entryId, type: "user" },
    { uuid: secondRef.entryId, type: "user" },
  ]);
  assert.throws(() => pathToLeaf(cyclic, byEntryId, firstRef), /parent cycle/);

  const lone = treeOf([{ ref: firstRef, parent: null }]);
  assert.throws(
    () => pathToLeaf(lone, entriesById([]), firstRef),
    /no entry for uuid/,
  );
});

test("treeChildren inverts the parent relation, roots under null", () => {
  const root: TreeNodeRef = { entryId: newEntryId() };
  const childA: TreeNodeRef = { entryId: newEntryId() };
  const childB: TreeNodeRef = { entryId: newEntryId() };
  const tree = treeOf([
    { ref: root, parent: null },
    { ref: childA, parent: root },
    { ref: childB, parent: root },
  ]);
  const children = treeChildren(tree);
  assert.deepEqual(children.get(null), [formatTreeNodeRef(root)]);
  assert.deepEqual(children.get(formatTreeNodeRef(root)), [
    formatTreeNodeRef(childA),
    formatTreeNodeRef(childB),
  ]);
  assert.equal(children.get(formatTreeNodeRef(childA)), undefined);
});
