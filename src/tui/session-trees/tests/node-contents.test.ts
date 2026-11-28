/**
 * What `SessionTrees` does with each kind of resolved node content: a
 * file change, a node without an entry, a steer's attachment, a uuid-less
 * entry; fixtures: ./fixtures.ts.
 */
import { sessionStartNodeId } from "../../../core/ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  entryEvent,
  fileChanged,
  rescan,
  scanComplete,
  SESSION_A,
  uuidlessEntryEvent,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import { assistantEntry } from "../../../core/session/entry-fixtures.ts";
import type { SessionEntry } from "../../../core/session/file.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import {
  ENTRIES,
  entryNode,
  historyNode,
  oneShotTrees,
  sessionTreeOver,
  stateWith,
  subscriptionNode,
} from "./fixtures.ts";

const stateA = stateWith(SESSION_A);
const UUIDLESS_ENTRY = { type: "summary", summary: "s" } as SessionEntry;

test("SessionTrees: a node holding sessionFileChanged restarts the trees over the retained entries; later entries stay first-wins", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES);
  sessionTrees.apply(
    SESSION_A,
    subscriptionNode(entryIdN(9), [rescan(SESSION_A, 9)], stateA),
  );
  assert.equal(sessionTrees.get(SESSION_A), sessionTree);
  assert.deepEqual(sessionTree.displayTree.parentMap, new Map());
  assert.equal(sessionTree.leaf, null);
  assert.equal(sessionTree.byEntryId.size, ENTRIES.length);
  // The forked file re-persists the entries; first-wins keeps the originals.
  sessionTrees.apply(SESSION_A, entryNode(ENTRIES[0]!, stateA));
  sessionTrees.apply(
    SESSION_A,
    entryNode(assistantEntry(entryIdN(2), "rewritten", entryIdN(1)), stateA),
  );
  const expected = oneShotTrees(ENTRIES.slice(0, 2));
  assert.deepEqual(
    sessionTree.displayTree.parentMap,
    expected.displayTree.parentMap,
  );
  assert.deepEqual(sessionTree.byEntryId.get(entryIdN(2)), ENTRIES[1]);
});

test("SessionTrees: a session's start node (sessionFileChanged, no entry) resets and pushes nothing", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 2));
  sessionTrees.apply(
    SESSION_A,
    subscriptionNode(
      sessionStartNodeId(SESSION_A),
      [fileChanged(SESSION_A)],
      stateA,
    ),
  );
  assert.equal(sessionTree.leaf, null);
  assert.deepEqual(
    [...sessionTree.byEntryId.keys()],
    [entryIdN(1), entryIdN(2)],
  );
});

test("SessionTrees: a subscription node without an entry (a query-only frame, a node pending in the seed) pushes nothing", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 2));
  sessionTrees.apply(SESSION_A, subscriptionNode(entryIdN(8), [], stateA));
  sessionTrees.apply(
    SESSION_A,
    subscriptionNode(entryIdN(900), [scanComplete], stateA),
  );
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(2) });
  assert.equal(sessionTree.byEntryId.size, 2);
});

test("SessionTrees: a steered prompt's node pushes the attachment it holds, under the attachment's own uuid", () => {
  const attachment: SessionEntry = {
    type: "attachment",
    uuid: entryIdN(7),
    parentUuid: entryIdN(2),
    attachment: {
      type: "queued_command",
      prompt: "steer text",
      source_uuid: entryIdN(9),
    },
  };
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 2));
  // The node is the steered prompt's (ResolutionBuffer records the
  // attachment under its source uuid), beside the dequeue.
  sessionTrees.apply(
    SESSION_A,
    subscriptionNode(
      entryIdN(9),
      [
        {
          kind: "userMessageDequeued",
          delivery: "steer",
          entryIds: [entryIdN(9)],
        },
        entryEvent(attachment, "none"),
      ],
      stateA,
    ),
  );
  assert.deepEqual(sessionTree.byEntryId.get(entryIdN(7)), attachment);
  assert.equal(sessionTree.byEntryId.has(entryIdN(9)), false);
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(7) });
});

test("SessionTrees: a uuid-less entry never reaches the trees, as a history node or a subscription node", () => {
  const { sessionTrees, sessionTree } = sessionTreeOver(ENTRIES.slice(0, 2));
  sessionTrees.apply(SESSION_A, historyNode(UUIDLESS_ENTRY));
  sessionTrees.apply(
    SESSION_A,
    subscriptionNode(entryIdN(990), [uuidlessEntryEvent(990)], stateA),
  );
  assert.equal(sessionTree.byEntryId.size, 2);
  assert.equal(sessionTree.displayTree.parentMap.size, 2);
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(2) });
});
