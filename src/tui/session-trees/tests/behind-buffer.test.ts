/**
 * `SessionTrees` fed by a real `ResolutionBuffer` over events folded
 * through `nextAgentState`, where the node sequence itself matters (a
 * rescan, a rollover).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  announcedA,
  assistantQuery,
  entryEvent,
  fileChanged,
  queryChanged,
  rescan,
  scanComplete,
  SESSION_A,
  SESSION_B,
  stateAfter,
} from "../../../core/agent-state/agent-event-fixtures.ts";
import { nextAgentState } from "../../../core/agent-state/index.ts";
import type { AgentEvent, AgentState } from "../../../core/protocol/index.ts";
import { ResolutionBuffer } from "../../../core/resolution-buffer/index.ts";
import { assistantEntry } from "../../../core/session/entry-fixtures.ts";
import { entryIdN } from "../../../core/id-fixtures.ts";
import { SessionTrees } from "../session-trees.ts";
import { failOnInvalid } from "./fixtures.ts";
import type { SessionEntry } from "../../../core/session/file.ts";

/** `SessionTrees` fed by a `ResolutionBuffer` over `seed` and its history
 *  entries, as interactive mode wires them. `deliver` plays the protocol
 *  client, which folds each event and hands it on with its state. An
 *  `onInvalid` from either fails the test. */
class Harness {
  state: AgentState;
  readonly sessionTrees = new SessionTrees(failOnInvalid);
  readonly buffer: ResolutionBuffer;

  constructor(seed: AgentState, historyEntries: readonly SessionEntry[]) {
    this.state = seed;
    this.buffer = new ResolutionBuffer(
      seed,
      historyEntries,
      (sessionId, resolvedNode) => {
        this.sessionTrees.apply(sessionId, resolvedNode);
      },
      failOnInvalid,
    );
  }

  deliver(...events: AgentEvent[]): void {
    for (const event of events) {
      this.state = nextAgentState(this.state, event);
      this.buffer.observe(event, this.state);
    }
  }
}

test("SessionTrees behind the buffer: a same-file rescan restarts the trees, keeps the entries, and the re-emitted entries rebuild them", () => {
  const harness = new Harness(announcedA, []);
  const entry1 = entryEvent(assistantEntry(entryIdN(1), "one"), "none");
  const entry2 = entryEvent(
    assistantEntry(entryIdN(2), "two", entryIdN(1)),
    "none",
  );
  harness.deliver(fileChanged(SESSION_A), scanComplete, entry1, entry2);
  const sessionTree = harness.sessionTrees.get(SESSION_A)!;
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(2) });
  harness.deliver(rescan(SESSION_A, 9));
  assert.deepEqual(sessionTree.displayTree.parentMap, new Map());
  assert.deepEqual(
    [...sessionTree.byEntryId.keys()],
    [entryIdN(1), entryIdN(2)],
  );
  harness.deliver(entry1, entry2, scanComplete);
  assert.equal(harness.sessionTrees.get(SESSION_A), sessionTree);
  assert.equal(sessionTree.displayTree.parentMap.size, 2);
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(2) });
});

test("SessionTrees behind the buffer: the history entries of a rescanned file fill the trees, and a later entry extends them", () => {
  // Attaching after a same-file rescan re-emitted entries 1 and 2: the
  // seed has resolved them, so they are history nodes.
  const entries = [
    assistantEntry(entryIdN(1), "one"),
    assistantEntry(entryIdN(2), "two", entryIdN(1)),
  ];
  const entryEvents = entries.map((entry) => entryEvent(entry, "none"));
  const seed = stateAfter(announcedA, [
    fileChanged(SESSION_A),
    scanComplete,
    ...entryEvents,
    rescan(SESSION_A, 9),
    ...entryEvents,
    { kind: "scanComplete", nodeId: entryIdN(10) },
  ]);
  const harness = new Harness(seed, entries);
  harness.deliver(
    entryEvent(assistantEntry(entryIdN(3), "three", entryIdN(2)), "none"),
  );
  assert.deepEqual(
    harness.sessionTrees
      .get(SESSION_A)!
      .pathToLeaf()
      .map((ref) => ref.entryId),
    [entryIdN(1), entryIdN(2), entryIdN(3)],
  );
});

test("SessionTrees behind the buffer: an entry awaiting its query echo is outside the trees and byEntryId until the echo resolves it", () => {
  const harness = new Harness(announcedA, []);
  const entry2 = entryEvent(assistantEntry(entryIdN(2), "two"), "expected");
  harness.deliver(fileChanged(SESSION_A), scanComplete, entry2);
  const sessionTree = harness.sessionTrees.get(SESSION_A)!;
  assert.equal(sessionTree.byEntryId.size, 0);
  assert.equal(sessionTree.leaf, null);
  harness.deliver(assistantQuery(2));
  assert.deepEqual([...sessionTree.byEntryId.keys()], [entryIdN(2)]);
  assert.deepEqual(sessionTree.leaf, { entryId: entryIdN(2) });
});

test("SessionTrees behind the buffer: entries follow the file session across a rollover, and the session the state dropped loses its trees", () => {
  const harness = new Harness(announcedA, []);
  harness.deliver(
    fileChanged(SESSION_A),
    scanComplete,
    entryEvent(assistantEntry(entryIdN(1), "one"), "none"),
  );
  assert.deepEqual(
    [...harness.sessionTrees.get(SESSION_A)!.byEntryId.keys()],
    [entryIdN(1)],
  );
  harness.deliver(
    queryChanged(SESSION_B),
    fileChanged(SESSION_B),
    scanComplete,
  );
  assert.equal(harness.sessionTrees.get(SESSION_A), undefined);
  harness.deliver(
    entryEvent(assistantEntry(entryIdN(2), "two"), "none"),
    entryEvent(assistantEntry(entryIdN(3), "three", entryIdN(2)), "none"),
  );
  assert.deepEqual(
    [...harness.sessionTrees.get(SESSION_B)!.byEntryId.keys()],
    [entryIdN(2), entryIdN(3)],
  );
  assert.deepEqual(harness.sessionTrees.get(SESSION_B)!.leaf, {
    entryId: entryIdN(3),
  });
});
