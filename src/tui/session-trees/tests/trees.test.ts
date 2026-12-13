/**
 * The trees `SessionTrees` builds from resolved nodes equal the one-shot
 * trees over the same entries; fixtures: ./fixtures.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_ID_A,
  SESSION_ID_B,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import { SessionTrees } from "../session-trees.ts";
import {
  ENTRIES,
  entryNode,
  oneShotTrees,
  sessionTreeOver,
  stateWith,
  toolCallEntry,
} from "./fixtures.ts";
import {
  historyResolvedNode,
  subscriptionResolvedNode,
} from "../../../core/resolution-buffer/resolved-node-fixtures.ts";
import { failOnInvalid } from "../../../core/tree/build-tree-fixtures.ts";
import {
  assistantEntry,
  userEntry,
} from "../../../core/session/entry-fixtures.ts";

const stateA = stateWith(SESSION_ID_A);

test("SessionTrees: a session has no trees until a node of it is applied", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  assert.equal(sessionTrees.get(SESSION_ID_A), undefined);
  sessionTrees.apply(SESSION_ID_A, historyResolvedNode(ENTRIES[0]!));
  assert.deepEqual(sessionTrees.get(SESSION_ID_A)!.leaf, {
    entryId: entryIdN(1),
  });
  assert.equal(sessionTrees.get(SESSION_ID_B), undefined);
});

test("SessionTrees: the rolling trees after N history nodes equal the one-shot trees over the same entries", () => {
  const { sessionTree } = sessionTreeOver(ENTRIES);
  const expected = oneShotTrees(ENTRIES);
  assert.deepEqual(
    sessionTree.displayTree.parentMap,
    expected.displayTree.parentMap,
  );
  assert.deepEqual(
    sessionTree.contextTree.parentMap,
    expected.contextTree.parentMap,
  );
  assert.deepEqual(sessionTree.leaf, expected.contextTree.leaf);
  assert.deepEqual(sessionTree.byEntryId, expected.byEntryId);
});

test("SessionTrees: history nodes followed by subscription nodes build the same trees as the entries in one shot", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 3));
  for (const entry of ENTRIES.slice(3)) {
    sessionTrees.apply(SESSION_ID_A, entryNode(entry, stateA));
  }
  const expected = oneShotTrees(ENTRIES);
  assert.deepEqual(
    sessionTree.displayTree.parentMap,
    expected.displayTree.parentMap,
  );
  assert.deepEqual(sessionTree.leaf, expected.contextTree.leaf);
  assert.deepEqual(sessionTree.byEntryId, expected.byEntryId);
});

test("SessionTrees: pathToLeaf renders a hidden relinked leaf as the visible node carrying it", () => {
  const { sessionTree } = sessionTreeOver(ENTRIES);
  // The context leaf is 3@5 (relinked, hidden); the display path ends at
  // the summary line that carries the preserved block.
  assert.deepEqual(sessionTree.leaf, {
    entryId: entryIdN(3),
    viaBoundary: entryIdN(5),
  });
  assert.deepEqual(
    sessionTree.pathToLeaf().map((ref) => ref.entryId),
    [entryIdN(1), entryIdN(2), entryIdN(3), entryIdN(5), entryIdN(6)],
  );
});

test("SessionTrees: pathToLeaf of a session without entries is empty", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  sessionTrees.apply(
    SESSION_ID_A,
    subscriptionResolvedNode(entryIdN(900), [], stateA),
  );
  const sessionTree = sessionTrees.get(SESSION_ID_A)!;
  assert.equal(sessionTree.leaf, null);
  assert.deepEqual(sessionTree.pathToLeaf(), []);
});

test("SessionTrees: byEntryId is first-wins per uuid across history and subscription nodes", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 2));
  sessionTrees.apply(
    SESSION_ID_A,
    historyResolvedNode(
      assistantEntry({
        uuid: entryIdN(2),
        text: "again",
        parentUuid: entryIdN(1),
      }),
    ),
  );
  sessionTrees.apply(
    SESSION_ID_A,
    entryNode(
      assistantEntry({
        uuid: entryIdN(2),
        text: "and again",
        parentUuid: entryIdN(1),
      }),
      stateA,
    ),
  );
  assert.deepEqual(sessionTree.byEntryId.get(entryIdN(2)), ENTRIES[1]);
  assert.equal(sessionTree.byEntryId.size, 2);
});

test("SessionTrees: toolCalls names each tool_use of the entries held, first-wins with its entry", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver([
    userEntry({ uuid: entryIdN(1), text: "run it" }),
    toolCallEntry(2, "tool-1", "Bash", { command: "ls" }, 1),
  ]);
  sessionTrees.apply(
    SESSION_ID_A,
    entryNode(
      toolCallEntry(3, "tool-2", "Read", { file_path: "/a" }, 2),
      stateA,
    ),
  );
  // A second entry under uuid 2 is not held, so its call is not tracked.
  sessionTrees.apply(
    SESSION_ID_A,
    entryNode(toolCallEntry(2, "tool-9", "Write", {}, 1), stateA),
  );
  assert.deepEqual(
    sessionTree.toolCalls,
    new Map([
      ["tool-1", { name: "Bash", input: { command: "ls" } }],
      ["tool-2", { name: "Read", input: { file_path: "/a" } }],
    ]),
  );
});
