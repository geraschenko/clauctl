/**
 * Fixtures follow the concrete examples in docs/specs/session-tree.md
 * (success criteria 2 and 3, and the worked examples).
 */

import {
  newEntryId,
  newSessionId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesById, type SessionEntry } from "../session/file.ts";
import { buildTree } from "./build-tree.ts";
import { toContextTree } from "./context-tree.ts";
import { toDisplayTree, type DisplayTree } from "./display-tree.ts";
import type { OnInvalid } from "./build-tree.ts";
import { failOnInvalid } from "./build-tree-fixtures.ts";
import {
  assistantEntry,
  boundaryEntry,
  callEntry,
  resultEntry,
  summaryEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

/** The whole-file display tree. */
function displayTreeOf(
  entries: SessionEntry[],
  onInvalid: OnInvalid = failOnInvalid,
): DisplayTree {
  const fullTree = buildTree(entries, onInvalid);
  const byEntryId = entriesById(entries);
  return toDisplayTree(fullTree, toContextTree(fullTree, byEntryId), byEntryId);
}

// --- session-tree.md's concrete examples --------------------------------------------

test("up_to compaction of a linear conversation renders linearly (criterion 2)", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid, e4.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: e4.uuid,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const e5 = userEntry({ parentUuid: e4.uuid, sessionId });
  const entries = [e1, e2, e3, e4, boundary, summary, e5];
  const display = displayTreeOf(entries);
  // One straight line: 1→2→3→4→B→S→5; the relinked rows are hidden.
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
      [boundary.uuid, e4.uuid],
      [summaryEntryId, boundary.uuid],
      [e5.uuid, summaryEntryId],
    ],
  );
  // The hidden relinked rows display as the summary row.
  for (const hiddenUuid of [e3.uuid, e4.uuid]) {
    assert.deepEqual(
      display.nearestVisibleNode({
        entryId: hiddenUuid,
        viaBoundary: boundary.uuid,
      }),
      { entryId: summaryEntryId },
    );
  }
  // A visible ref displays as itself.
  assert.deepEqual(display.nearestVisibleNode({ entryId: e5.uuid }), {
    entryId: e5.uuid,
  });
});

test("stacked compactions render as one straight line (criterion 2)", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const s1EntryId = newEntryId();
  const b1 = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid, e4.uuid],
    anchorUuid: s1EntryId,
    logicalParentUuid: e4.uuid,
  });
  const s1 = summaryEntry({ parentUuid: b1.uuid, sessionId, uuid: s1EntryId });
  const e5 = userEntry({ parentUuid: e4.uuid, sessionId });
  const e6 = assistantEntry({ parentUuid: e5.uuid, sessionId });
  const s2EntryId = newEntryId();
  const b2 = boundaryEntry({
    sessionId,
    preservedUuids: [e5.uuid, e6.uuid],
    anchorUuid: s2EntryId,
    logicalParentUuid: e6.uuid,
  });
  const s2 = summaryEntry({ parentUuid: b2.uuid, sessionId, uuid: s2EntryId });
  const e7 = userEntry({ parentUuid: e6.uuid, sessionId });
  const entries = [e1, e2, e3, e4, b1, s1, e5, e6, b2, s2, e7];
  const display = displayTreeOf(entries);
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
      [b1.uuid, e4.uuid],
      [s1EntryId, b1.uuid],
      [e5.uuid, s1EntryId],
      [e6.uuid, e5.uuid],
      [b2.uuid, e6.uuid],
      [s2EntryId, b2.uuid],
      [e7.uuid, s2EntryId],
    ],
  );
  // Each boundary's hidden block displays as its own summary row.
  for (const [hiddenUuid, boundaryUuid, rowEntryId] of [
    [e3.uuid, b1.uuid, s1EntryId],
    [e4.uuid, b1.uuid, s1EntryId],
    [e5.uuid, b2.uuid, s2EntryId],
    [e6.uuid, b2.uuid, s2EntryId],
  ] as const) {
    assert.deepEqual(
      display.nearestVisibleNode({
        entryId: hiddenUuid,
        viaBoundary: boundaryUuid,
      }),
      { entryId: rowEntryId },
    );
  }
});

test("from-shape rewind with summary and a new turn: the summary forks off the rewind target, no boundary row", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const fromBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const fromSummary = summaryEntry({
    parentUuid: fromBoundary.uuid,
    sessionId,
  });
  const e5 = userEntry({ parentUuid: fromSummary.uuid, sessionId });
  const entries = [e1, e2, e3, e4, fromBoundary, fromSummary, e5];
  const display = displayTreeOf(entries);
  const { parentMap } = display;
  // [1,2] reproduces raw 2's context: `fromBoundary` has no row (its anchor is itself,
  // so it is not an up_to summary boundary); `fromSummary`, under the hidden block in
  // the full tree, displays under the branch point.
  assert.equal(parentMap.has(fromBoundary.uuid), false);
  assert.deepEqual(display.nearestVisibleNode({ entryId: fromBoundary.uuid }), {
    entryId: e2.uuid,
  });
  assert.equal(parentMap.get(fromSummary.uuid), e2.uuid);
  assert.equal(parentMap.get(e5.uuid), fromSummary.uuid);
  // The abandoned branch stays visible.
  assert.equal(parentMap.get(e3.uuid), e2.uuid);
  assert.equal(parentMap.get(e4.uuid), e3.uuid);
});

test("boundary rewind with no summary and no new turn is invisible (criterion 3)", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const fromBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const entries = [e1, e2, e3, e4, fromBoundary];
  const display = displayTreeOf(entries);
  // Indistinguishable from a plain tail rewind: 1 → 2 → 3 → 4, no X row.
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
    ],
  );
  // The leaf ref 2@X displays as visible row 2 for the marker.
  assert.deepEqual(
    display.nearestVisibleNode({
      entryId: e2.uuid,
      viaBoundary: fromBoundary.uuid,
    }),
    { entryId: e2.uuid },
  );
  assert.deepEqual(
    display.nearestVisibleNode({
      entryId: e1.uuid,
      viaBoundary: fromBoundary.uuid,
    }),
    { entryId: e2.uuid },
  );
  assert.deepEqual(display.nearestVisibleNode({ entryId: fromBoundary.uuid }), {
    entryId: e2.uuid,
  });
});

test("stacked pure rewinds have no rows", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  // Two navigation rewinds in a row, neither followed by a turn.
  const x1 = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const x2 = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid],
    logicalParentUuid: e2.uuid,
  });
  const entries = [e1, e2, x1, x2];
  const display = displayTreeOf(entries);
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
    ],
  );
  assert.deepEqual(display.nearestVisibleNode({ entryId: x1.uuid }), {
    entryId: e2.uuid,
  });
  assert.deepEqual(display.nearestVisibleNode({ entryId: x2.uuid }), {
    entryId: e1.uuid,
  });
});

// Boundaries stack: a native /compact after a tail-rewind boundary lists a
// suffix of the rewound context, so its ═ hangs under the rewound tip.
test("a native /compact after a tail-rewind boundary hangs under the rewound tip", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const fromBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const summaryEntryId = newEntryId();
  const upToBoundary = boundaryEntry({
    sessionId,
    preservedUuids: [e2.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: e2.uuid,
  });
  const summary = summaryEntry({
    parentUuid: upToBoundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  const e5 = userEntry({ parentUuid: e2.uuid, sessionId });
  const display = displayTreeOf([
    e1,
    e2,
    e3,
    e4,
    fromBoundary,
    upToBoundary,
    summary,
    e5,
  ]);
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [e3.uuid, e2.uuid],
      [e4.uuid, e3.uuid],
      [upToBoundary.uuid, e2.uuid],
      [summaryEntryId, upToBoundary.uuid],
      [e5.uuid, summaryEntryId],
    ],
  );
  assert.deepEqual(
    display.nearestVisibleNode({
      entryId: e2.uuid,
      viaBoundary: fromBoundary.uuid,
    }),
    { entryId: e2.uuid },
  );
  assert.deepEqual(
    display.nearestVisibleNode({
      entryId: e2.uuid,
      viaBoundary: upToBoundary.uuid,
    }),
    { entryId: summaryEntryId },
  );
});

test("boundaries with no applicable relink stay visible in place", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  // A context wipe is a real event: empty preserved list, visible.
  const wipe = boundaryEntry({
    sessionId,
    preservedUuids: [],
    logicalParentUuid: e2.uuid,
  });
  const entries = [e1, e2, wipe];
  const { parentMap } = displayTreeOf(entries);
  assert.equal(parentMap.get(wipe.uuid), e2.uuid);
  assert.equal(parentMap.size, 3);

  // An invalid relink keeps its boundary visible too.
  const invalid = boundaryEntry({
    sessionId,
    preservedUuids: [newEntryId()],
    logicalParentUuid: e2.uuid,
  });
  const corruptEntries = [e1, e2, invalid];
  const display = displayTreeOf(corruptEntries, () => {});
  assert.equal(display.parentMap.get(invalid.uuid), e2.uuid);
});

test("a duplicated boundary uuid is first-wins even when the first copy is metadata-less", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const bEntryId = newEntryId();
  const metadataless: SessionEntry & { uuid: EntryId } = {
    uuid: bEntryId,
    parentUuid: null,
    logicalParentUuid: e2.uuid,
    type: "system",
    subtype: "compact_boundary",
    sessionId,
    compactMetadata: { trigger: "auto" },
  };
  // A divergent later copy (valid non-empty relink) — buildTree skips it
  // entirely, so the display transform must not treat B as a candidate.
  const validCopy: SessionEntry = {
    ...metadataless,
    compactMetadata: {
      trigger: "manual",
      preservedMessages: {
        anchorUuid: bEntryId,
        uuids: [e1.uuid, e2.uuid],
        allUuids: [e1.uuid, e2.uuid],
      },
    },
  };
  const entries = [e1, e2, metadataless, validCopy];
  const display = displayTreeOf(entries);
  // The metadata-less first occurrence governs: B stays visible in place.
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1.uuid, null],
      [e2.uuid, e1.uuid],
      [bEntryId, e2.uuid],
    ],
  );
  assert.deepEqual(display.nearestVisibleNode({ entryId: bEntryId }), {
    entryId: bEntryId,
  });
});

// --- parallel-group linearization (via the context tree) ---------------------

test("a parallel turn linearizes in file order; later forks off its rows stay forks", () => {
  // The readonly-fold shape: callB chains off callA, resultB is written
  // first, the continuation parents on resultA (the last-written result).
  const sessionId = newSessionId();
  const messageId = "msg_par";
  const u1 = userEntry({ sessionId });
  const thinking: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: u1.uuid,
    type: "assistant",
    sessionId,
    message: {
      role: "assistant",
      id: messageId,
      content: [{ type: "thinking", thinking: "hm", signature: "sig" }],
    },
  };
  const callA = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_A",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_B",
  });
  const resultB = resultEntry(callB, { sessionId });
  const resultA = resultEntry(callA, { sessionId });
  const u2 = userEntry({ parentUuid: resultA.uuid, sessionId });
  // Forks written after the group ended keep their raw parents; the
  // loader would splice resultA back in for forkOffResult (enumerated
  // divergence in docs/specs/context-tree.md, Edge cases).
  const forkOffResult = userEntry({ parentUuid: resultB.uuid, sessionId });
  const forkOffCall = userEntry({ parentUuid: callA.uuid, sessionId });
  const entries = [
    u1,
    thinking,
    callA,
    callB,
    resultB,
    resultA,
    u2,
    forkOffResult,
    forkOffCall,
  ];
  const display = displayTreeOf(entries);
  assert.deepEqual(
    [...display.parentMap],
    [
      [u1.uuid, null],
      [thinking.uuid, u1.uuid],
      [callA.uuid, thinking.uuid],
      [callB.uuid, callA.uuid],
      [resultB.uuid, callB.uuid],
      [resultA.uuid, resultB.uuid],
      [u2.uuid, resultA.uuid],
      [forkOffResult.uuid, resultB.uuid],
      [forkOffCall.uuid, callA.uuid],
    ],
  );
});

test("an interleaved same-id turn comes out identity", () => {
  // call → result → call → result, one message.id: later calls parent onto
  // already-arrived results (observed in real sessions, e.g. group gzs8Qh
  // in session 4d92f439). Chronological linearization restates the raw
  // chain.
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const callA = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_inter",
    callId: "toolu_A",
  });
  const resultA = resultEntry(callA, { sessionId });
  const callB = callEntry({
    parentUuid: resultA.uuid,
    sessionId,
    apiMessageId: "msg_inter",
    callId: "toolu_B",
  });
  const resultB = resultEntry(callB, { sessionId });
  const u2 = userEntry({ parentUuid: resultB.uuid, sessionId });
  const entries = [u1, callA, resultA, callB, resultB, u2];
  const display = displayTreeOf(entries);
  assert.deepEqual(
    [...display.parentMap],
    [
      [u1.uuid, null],
      [callA.uuid, u1.uuid],
      [resultA.uuid, callA.uuid],
      [callB.uuid, resultA.uuid],
      [resultB.uuid, callB.uuid],
      [u2.uuid, resultB.uuid],
    ],
  );
});

test("a rootless hidden chain displays no row", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  // Dangling anchor: the block roots in the full tree; its rows have no
  // visible ancestor.
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid],
    anchorUuid: newEntryId(),
    logicalParentUuid: e1.uuid,
  });
  const entries = [e1, boundary];
  const display = displayTreeOf(entries, () => {});
  assert.equal(
    display.nearestVisibleNode({
      entryId: e1.uuid,
      viaBoundary: boundary.uuid,
    }),
    undefined,
  );
});

// --- context-tree placement (docs/specs/context-tree.md) ---------------------

/** A linear chain of `length` turns, user/assistant alternating. */
function linearChain(
  sessionId: SessionId,
  length: number,
): (SessionEntry & { uuid: EntryId })[] {
  const chain = [userEntry({ sessionId })];
  for (let index = 1; index < length; index++) {
    const parent = chain[index - 1]!.uuid;
    chain.push(
      index % 2 === 0
        ? userEntry({ parentUuid: parent, sessionId })
        : assistantEntry({ parentUuid: parent, sessionId }),
    );
  }
  return chain;
}

test("rewind-and-append shows the extension as relinked rows under the branch point, no boundary row (criterion 3)", () => {
  const sessionId = newSessionId();
  const chain = linearChain(sessionId, 8);
  const [e1, e2, e3, e4, e5, e6, e7, e8] = chain;
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [
      e1!.uuid,
      e2!.uuid,
      e3!.uuid,
      e4!.uuid,
      e7!.uuid,
      e8!.uuid,
    ],
    logicalParentUuid: e4!.uuid,
  });
  const e9 = userEntry({ parentUuid: e8!.uuid, sessionId });
  const entries = [...chain, boundary, e9];
  const display = displayTreeOf(entries);
  const relinked = (entry: SessionEntry & { uuid: EntryId }): string =>
    `${entry.uuid}@${boundary.uuid}`;
  assert.deepEqual(
    [...display.parentMap],
    [
      [e1!.uuid, null],
      [e2!.uuid, e1!.uuid],
      [e3!.uuid, e2!.uuid],
      [e4!.uuid, e3!.uuid],
      [e5!.uuid, e4!.uuid],
      [e6!.uuid, e5!.uuid],
      [e7!.uuid, e6!.uuid],
      [e8!.uuid, e7!.uuid],
      [relinked(e7!), e4!.uuid],
      [relinked(e8!), relinked(e7!)],
      [e9.uuid, relinked(e8!)],
    ],
  );
  // The hidden matched prefix and the boundary itself display as the
  // branch point.
  for (const entry of [e1!, e2!, e3!, e4!]) {
    assert.deepEqual(
      display.nearestVisibleNode({
        entryId: entry.uuid,
        viaBoundary: boundary.uuid,
      }),
      { entryId: e4!.uuid },
    );
  }
  assert.deepEqual(display.nearestVisibleNode({ entryId: boundary.uuid }), {
    entryId: e4!.uuid,
  });
});

test("an explicit list that reproduces no context is a new root with its block visible (criterion 4)", () => {
  const sessionId = newSessionId();
  const chain = linearChain(sessionId, 5);
  const [e1, e2, e3, e4, e5] = chain;
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e3!.uuid, e4!.uuid, e5!.uuid],
    logicalParentUuid: e5!.uuid,
  });
  const entries = [...chain, boundary];
  const { parentMap } = displayTreeOf(entries);
  const relinked = (entry: SessionEntry & { uuid: EntryId }): string =>
    `${entry.uuid}@${boundary.uuid}`;
  assert.deepEqual(
    [...parentMap],
    [
      [e1!.uuid, null],
      [e2!.uuid, e1!.uuid],
      [e3!.uuid, e2!.uuid],
      [e4!.uuid, e3!.uuid],
      [e5!.uuid, e4!.uuid],
      [boundary.uuid, null],
      [relinked(e3!), boundary.uuid],
      [relinked(e4!), relinked(e3!)],
      [relinked(e5!), relinked(e4!)],
    ],
  );
});

test("a summary boundary reproducing a prefix of a hidden block is a new root (criterion 5)", () => {
  const sessionId = newSessionId();
  const [e1, e2, e3, e4] = linearChain(sessionId, 4);
  const s1EntryId = newEntryId();
  const b1 = boundaryEntry({
    sessionId,
    preservedUuids: [e3!.uuid, e4!.uuid],
    anchorUuid: s1EntryId,
    logicalParentUuid: e4!.uuid,
  });
  const s1 = summaryEntry({ parentUuid: b1.uuid, sessionId, uuid: s1EntryId });
  const s2EntryId = newEntryId();
  const b2 = boundaryEntry({
    sessionId,
    preservedUuids: [s1EntryId, e3!.uuid],
    anchorUuid: s2EntryId,
    logicalParentUuid: e4!.uuid,
  });
  const s2 = summaryEntry({ parentUuid: b2.uuid, sessionId, uuid: s2EntryId });
  const entries = [e1!, e2!, e3!, e4!, b1, s1, b2, s2];
  const { parentMap } = displayTreeOf(entries);
  assert.equal(parentMap.get(b1.uuid), e4!.uuid);
  assert.equal(parentMap.get(b2.uuid), null);
  assert.equal(parentMap.get(s2EntryId), b2.uuid);
  // B2's block is visible under its summary.
  assert.equal(parentMap.get(`${s1EntryId}@${b2.uuid}`), s2EntryId);
  assert.equal(
    parentMap.get(`${e3!.uuid}@${b2.uuid}`),
    `${s1EntryId}@${b2.uuid}`,
  );
});

test("a boundary can branch off a visible relinked row (criterion 6)", () => {
  const sessionId = newSessionId();
  const chain = linearChain(sessionId, 8);
  const [e1, e2, e3, e4, , , e7, e8] = chain;
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [
      e1!.uuid,
      e2!.uuid,
      e3!.uuid,
      e4!.uuid,
      e7!.uuid,
      e8!.uuid,
    ],
    logicalParentUuid: e4!.uuid,
  });
  const e9 = userEntry({ parentUuid: e8!.uuid, sessionId });
  const e10 = assistantEntry({ parentUuid: e9.uuid, sessionId });
  const b2 = boundaryEntry({
    sessionId,
    preservedUuids: [
      e1!.uuid,
      e2!.uuid,
      e3!.uuid,
      e4!.uuid,
      e7!.uuid,
      e10.uuid,
    ],
    logicalParentUuid: e10.uuid,
  });
  const entries = [...chain, boundary, e9, e10, b2];
  const display = displayTreeOf(entries);
  assert.equal(
    display.parentMap.get(`${e10.uuid}@${b2.uuid}`),
    `${e7!.uuid}@${boundary.uuid}`,
  );
  assert.equal(display.parentMap.has(b2.uuid), false);
  assert.deepEqual(
    display.nearestVisibleNode({ entryId: e7!.uuid, viaBoundary: b2.uuid }),
    {
      entryId: e7!.uuid,
      viaBoundary: boundary.uuid,
    },
  );
});
