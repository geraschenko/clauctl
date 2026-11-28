/**
 * `SessionTrees` keeps one set of trees per session and drops a session's
 * when a subscription node's state no longer holds it; fixtures:
 * ./fixtures.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_A,
  SESSION_B,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import { userEntry } from "../../../core/session/entry-fixtures.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import { SessionTrees } from "../session-trees.ts";
import {
  entryNode,
  failOnInvalid,
  historyNode,
  stateWith,
} from "./fixtures.ts";

test("SessionTrees: each session has its own trees", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  const both = stateWith(SESSION_A, SESSION_B);
  sessionTrees.apply(SESSION_A, entryNode(userEntry(entryIdN(1), "a"), both));
  sessionTrees.apply(SESSION_B, entryNode(userEntry(entryIdN(2), "b"), both));
  assert.deepEqual(
    [...sessionTrees.get(SESSION_A)!.byEntryId.keys()],
    [entryIdN(1)],
  );
  assert.deepEqual(
    [...sessionTrees.get(SESSION_B)!.byEntryId.keys()],
    [entryIdN(2)],
  );
  assert.deepEqual(sessionTrees.get(SESSION_B)!.leaf, { entryId: entryIdN(2) });
});

test("SessionTrees: a subscription node whose state lacks a session drops that session's trees; a history node drops none", () => {
  const sessionTrees = new SessionTrees(failOnInvalid);
  sessionTrees.apply(SESSION_A, historyNode(userEntry(entryIdN(1), "a")));
  sessionTrees.apply(SESSION_B, historyNode(userEntry(entryIdN(2), "b")));
  assert.notEqual(sessionTrees.get(SESSION_A), undefined);
  assert.notEqual(sessionTrees.get(SESSION_B), undefined);
  sessionTrees.apply(
    SESSION_B,
    entryNode(userEntry(entryIdN(3), "c", entryIdN(2)), stateWith(SESSION_B)),
  );
  assert.equal(sessionTrees.get(SESSION_A), undefined);
  assert.deepEqual(sessionTrees.get(SESSION_B)!.leaf, { entryId: entryIdN(3) });
});
