/**
 * `SessionTrees` keeps one set of trees per session and drops a session's
 * when a subscription node's state no longer holds it; fixtures:
 * ./fixtures.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_ID_A,
  SESSION_ID_B,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import { SessionTrees } from "../session-trees.ts";
import { entryNode, stateWith } from "./fixtures.ts";
import { historyResolvedNode } from "../../../core/resolution-buffer/resolved-node-fixtures.ts";
import { failOnInvalid } from "../../../core/tree/build-tree-fixtures.ts";
import { userEntry } from "../../../core/session/entry-fixtures.ts";

test("SessionTrees: each session has its own trees", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  const both = stateWith(SESSION_ID_A, SESSION_ID_B);
  sessionTrees.apply(
    SESSION_ID_A,
    entryNode(userEntry({ uuid: entryIdN(1), text: "a" }), both),
  );
  sessionTrees.apply(
    SESSION_ID_B,
    entryNode(userEntry({ uuid: entryIdN(2), text: "b" }), both),
  );
  assert.deepEqual(
    [...sessionTrees.get(SESSION_ID_A)!.byEntryId.keys()],
    [entryIdN(1)],
  );
  assert.deepEqual(
    [...sessionTrees.get(SESSION_ID_B)!.byEntryId.keys()],
    [entryIdN(2)],
  );
  assert.deepEqual(sessionTrees.get(SESSION_ID_B)!.leaf, {
    entryId: entryIdN(2),
  });
});

test("SessionTrees: a subscription node whose state lacks a session drops that session's trees; a history node drops none", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  sessionTrees.apply(
    SESSION_ID_A,
    historyResolvedNode(userEntry({ uuid: entryIdN(1), text: "a" })),
  );
  sessionTrees.apply(
    SESSION_ID_B,
    historyResolvedNode(userEntry({ uuid: entryIdN(2), text: "b" })),
  );
  assert.notEqual(sessionTrees.get(SESSION_ID_A), undefined);
  assert.notEqual(sessionTrees.get(SESSION_ID_B), undefined);
  sessionTrees.apply(
    SESSION_ID_B,
    entryNode(
      userEntry({ uuid: entryIdN(3), text: "c", parentUuid: entryIdN(2) }),
      stateWith(SESSION_ID_B),
    ),
  );
  assert.equal(sessionTrees.get(SESSION_ID_A), undefined);
  assert.deepEqual(sessionTrees.get(SESSION_ID_B)!.leaf, {
    entryId: entryIdN(3),
  });
});
