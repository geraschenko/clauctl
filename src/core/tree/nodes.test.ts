import { testEntryId } from "../id-fixtures.ts";
import { newEntryId, type EntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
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

const entryId = (): EntryId => newEntryId();

test("formatTreeNodeRef/parseTreeNodeRef round-trip", () => {
  const raw = { entryId: entryId() };
  const via = { entryId: entryId(), viaBoundary: entryId() };
  assert.deepEqual(parseTreeNodeRef(formatTreeNodeRef(raw)), raw);
  assert.deepEqual(parseTreeNodeRef(formatTreeNodeRef(via)), via);
  assert.equal(formatTreeNodeRef(raw), raw.entryId);
  assert.equal(formatTreeNodeRef(via), `${via.entryId}@${via.viaBoundary}`);
});

test("parseTreeNodeRef rejects malformed input", () => {
  const good = entryId();
  for (const bad of [
    "",
    "not-a-uuid",
    `${good}@`,
    `@${good}`,
    `${good}@not-a-uuid`,
    `${good}@${good}@${good}`,
    `${good} `,
  ]) {
    assert.throws(() => parseTreeNodeRef(bad), /expected "<uuid>"/);
  }
});

test("resolveTreeNodeRef resolves prefixes per half, passes full uuids through", () => {
  const target = testEntryId("aaaaaaaa-0000-4000-8000-000000000001");
  const boundary = testEntryId("bbbbbbbb-0000-4000-8000-000000000002");
  const entryIds = new Set([target, boundary]);
  assert.deepEqual(resolveTreeNodeRef("aa", entryIds), { entryId: target });
  assert.deepEqual(resolveTreeNodeRef("aa@bb", entryIds), {
    entryId: target,
    viaBoundary: boundary,
  });
  assert.deepEqual(resolveTreeNodeRef(`${target}@bb`, entryIds), {
    entryId: target,
    viaBoundary: boundary,
  });
  // A full uuid is never checked against the session (the daemon keeps
  // membership validation).
  const absent = testEntryId("cccccccc-0000-4000-8000-000000000003");
  assert.deepEqual(resolveTreeNodeRef(absent, entryIds), {
    entryId: absent,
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
  const firstEntryId = entryId();
  const secondEntryId = entryId();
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
  const rootEntry: SessionEntry = { uuid: entryId(), type: "user" };
  const childEntry: SessionEntry = { uuid: entryId(), type: "assistant" };
  const otherEntry: SessionEntry = { uuid: entryId(), type: "assistant" };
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
  assert.deepEqual(pathToLeaf(tree, byEntryId, { entryId: entryId() }), []);
});

test("pathToLeaf distinguishes occurrences by viaBoundary", () => {
  const entry: SessionEntry = { uuid: entryId(), type: "user" };
  const boundary: SessionEntry = {
    uuid: entryId(),
    type: "system",
    subtype: "compact_boundary",
  };
  const raw: TreeNodeRef = { entryId: entry.uuid! };
  const boundaryRef: TreeNodeRef = { entryId: boundary.uuid! };
  const relinked: TreeNodeRef = {
    entryId: entry.uuid!,
    viaBoundary: boundary.uuid!,
  };
  const tree = treeOf([
    { ref: raw, parent: null },
    { ref: boundaryRef, parent: raw },
    { ref: relinked, parent: boundaryRef },
  ]);
  const byEntryId = entriesById([entry, boundary]);

  // A bare ref stops at the raw occurrence; the via ref walks into the
  // substructure.
  assert.deepEqual(pathToLeaf(tree, byEntryId, raw), [raw]);
  assert.deepEqual(pathToLeaf(tree, byEntryId, relinked), [
    raw,
    boundaryRef,
    relinked,
  ]);
});

test("pathToLeaf throws on a parent cycle and on a missing entry", () => {
  const firstRef: TreeNodeRef = { entryId: entryId() };
  const secondRef: TreeNodeRef = { entryId: entryId() };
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
  const root: TreeNodeRef = { entryId: entryId() };
  const childA: TreeNodeRef = { entryId: entryId() };
  const childB: TreeNodeRef = { entryId: entryId() };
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
