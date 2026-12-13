/**
 * Examples from docs/specs/context-tree.md. The property test of success
 * criterion 1 (contextAt ≡ loadedContext at settled prefixes) lives in
 * src/loader-oracle/context-check.test.ts.
 */

import { newEntryId, newSessionId, type EntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  entriesById,
  type SessionEntry,
  type UuidEntry,
} from "../session/file.ts";
import { buildTree, SessionTreeBuilder } from "./build-tree.ts";
import {
  ContextTreeBuilder,
  matchPreservedList,
  toContextTree,
} from "./context-tree.ts";
import { formatTreeNodeRef } from "./nodes.ts";
import {
  assistantEntry,
  boundaryEntry,
  callEntry,
  resultEntry,
  skillTailFixture,
  summaryEntry,
  systemEntry,
  thinkingEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

test("tail rows under a group row stay in the group: the context is linear in file order", () => {
  const { entries: groupEntries, next } = skillTailFixture();
  const entries = [...groupEntries, next];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesById(entries),
  );
  assert.deepEqual(contextTree.excludedIds, new Set());
  assert.deepEqual(
    contextTree.contextAt({ entryId: entries.at(-1)!.uuid }),
    entries.map((entry) => ({ entryId: entry.uuid })),
  );
});

// Session ba00041e's refusal (docs/session-views.md, display-only rows): the
// rows stay inline in the parent map the display tree reads, the context
// skips them, and a rewind to either lands on the call's context.
test("a refusal under a call is display-only: inline in the group, absent from every context", () => {
  const sessionId = newSessionId();
  const prompt = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: prompt.uuid,
    sessionId,
    apiMessageId: "msg_refused",
    callId: "toolu_R",
    timestamp: "T1",
  });
  const refusal: UuidEntry = {
    ...systemEntry({ parentUuid: call.uuid, sessionId }),
    subtype: "model_refusal_no_fallback",
  };
  const apiError = assistantEntry({ parentUuid: refusal.uuid, sessionId });
  const result = resultEntry(call, { sessionId, timestamp: "T2" });
  const entries = [prompt, call, refusal, apiError, result];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesById(entries),
  );
  const contextEntryIdsAt = (leafEntryId: EntryId): EntryId[] =>
    contextTree.contextAt({ entryId: leafEntryId }).map((ref) => ref.entryId);
  assert.equal(
    contextTree.parentMap.get(formatTreeNodeRef({ entryId: result.uuid })),
    formatTreeNodeRef({ entryId: apiError.uuid }),
  );
  assert.deepEqual(contextEntryIdsAt(result.uuid), [
    prompt.uuid,
    call.uuid,
    result.uuid,
  ]);
  assert.deepEqual(contextEntryIdsAt(apiError.uuid), [prompt.uuid, call.uuid]);
  assert.deepEqual(contextEntryIdsAt(refusal.uuid), [prompt.uuid, call.uuid]);
});

// --- leaf --------------------------------------------------------------------

function leafOf(
  entries: SessionEntry[],
): ReturnType<typeof toContextTree>["leaf"] {
  return toContextTree(
    buildTree(entries, () => {}),
    entriesById(entries),
  ).leaf;
}

test("leaf: a bare wipe is null; up_to lands on the last preserved relinked row; from-shape on the summary", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const wipe = boundaryEntry({ sessionId, preservedUuids: [] });
  assert.equal(leafOf([e1, e2, wipe]), null);

  const summaryEntryId = newEntryId();
  const upTo = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: e2.uuid,
  });
  const summary = summaryEntry({
    parentUuid: upTo.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  assert.deepEqual(leafOf([e1, e2, upTo, summary]), {
    entryId: e2.uuid,
    viaBoundary: upTo.uuid,
  });

  const from = boundaryEntry({
    sessionId,
    preservedUuids: [e1.uuid, e2.uuid],
    logicalParentUuid: e2.uuid,
  });
  const fromSummary = summaryEntry({ parentUuid: from.uuid, sessionId });
  assert.deepEqual(leafOf([e1, e2, from, fromSummary]), {
    entryId: fromSummary.uuid,
  });
});

test("leaf: a trailing system entry is the leaf, and its context is the whole chain", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const d2 = systemEntry({ parentUuid: e2.uuid, sessionId });
  const entries = [e1, e2, d2];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesById(entries),
  );
  assert.deepEqual(contextTree.leaf, { entryId: d2.uuid });
  assert.deepEqual(
    contextTree.contextAt(contextTree.leaf!).map((ref) => ref.entryId),
    [e1.uuid, e2.uuid, d2.uuid],
  );
});

test("contextAt throws on an unknown ref", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const contextTree = toContextTree(
    buildTree([e1], () => {}),
    entriesById([e1]),
  );
  assert.throws(
    () => contextTree.contextAt({ entryId: newEntryId() }),
    /not a context-tree occurrence/,
  );
});

// --- matching: context-tree.md's examples -------------------------------------------

/** The context tree of `entries` and the materialized set at the moment
 *  the display pass reaches `boundary` (every full-tree occurrence before
 *  its row). */
function matchingInputs(
  entries: SessionEntry[],
  boundary: SessionEntry & { uuid: EntryId },
): {
  contextTree: ReturnType<typeof toContextTree>;
  materialized: Set<string>;
} {
  const fullTree = buildTree(entries, () => {});
  const materialized = new Set<string>();
  for (const id of fullTree.keys()) {
    if (id === boundary.uuid) {
      break;
    }
    materialized.add(id);
  }
  return {
    contextTree: toContextTree(fullTree, entriesById(entries)),
    materialized,
  };
}

test("native compact: the relaxed start rule steps 3 → 4; pure rewind onto raw 4", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  const e3 = userEntry({ parentUuid: e2.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const sEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [e3.uuid, e4.uuid],
    anchorUuid: sEntryId,
    logicalParentUuid: e4.uuid,
  });
  const entries = [
    e1,
    e2,
    e3,
    e4,
    boundary,
    summaryEntry({ parentUuid: boundary.uuid, sessionId, uuid: sEntryId }),
  ];
  const { contextTree, materialized } = matchingInputs(entries, boundary);
  assert.deepEqual(
    matchPreservedList(
      contextTree,
      [e3.uuid, e4.uuid],
      true,
      materialized,
      new Set(),
    ),
    { branchPoint: e4.uuid, remainderFrom: 2 },
  );
  // Without a summary the strict start rule applies: 3 is not a context
  // root, so the same list matches nothing.
  assert.equal(
    matchPreservedList(
      contextTree,
      [e3.uuid, e4.uuid],
      false,
      materialized,
      new Set(),
    ),
    undefined,
  );
});

test("rewind-and-append: the match ends where the list leaves the chain", () => {
  const sessionId = newSessionId();
  const chain = [userEntry({ sessionId })];
  for (let index = 1; index < 8; index++) {
    const parent = chain[index - 1]!.uuid;
    chain.push(
      index % 2 === 0
        ? userEntry({ parentUuid: parent, sessionId })
        : assistantEntry({ parentUuid: parent, sessionId }),
    );
  }
  const [e1, e2, e3, e4, , , e7, e8] = chain;
  const preserved = [
    e1!.uuid,
    e2!.uuid,
    e3!.uuid,
    e4!.uuid,
    e7!.uuid,
    e8!.uuid,
  ];
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: preserved,
    logicalParentUuid: e4!.uuid,
  });
  const entries = [...chain, boundary];
  const { contextTree, materialized } = matchingInputs(entries, boundary);
  assert.deepEqual(
    matchPreservedList(contextTree, preserved, false, materialized, new Set()),
    { branchPoint: e4!.uuid, remainderFrom: 4 },
  );
});

test("branching off a relinked row: the deepest set is the earlier boundary's visible block row", () => {
  const sessionId = newSessionId();
  const chain = [userEntry({ sessionId })];
  for (let index = 1; index < 8; index++) {
    const parent = chain[index - 1]!.uuid;
    chain.push(
      index % 2 === 0
        ? userEntry({ parentUuid: parent, sessionId })
        : assistantEntry({ parentUuid: parent, sessionId }),
    );
  }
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
  const { contextTree, materialized } = matchingInputs(entries, b2);
  const relinked = (entry: SessionEntry & { uuid: EntryId }): string =>
    formatTreeNodeRef({ entryId: entry.uuid, viaBoundary: boundary.uuid });
  // B's matched prefix [1..4] is hidden by the time B2 is matched; 7 steps
  // to 7@B only (raw 7's predecessor is 6), and 10 steps nowhere.
  const hidden = new Set([e1!, e2!, e3!, e4!].map(relinked));
  assert.deepEqual(
    matchPreservedList(
      contextTree,
      [e1!.uuid, e2!.uuid, e3!.uuid, e4!.uuid, e7!.uuid, e10.uuid],
      false,
      materialized,
      hidden,
    ),
    { branchPoint: relinked(e7!), remainderFrom: 5 },
  );
});

test("a prefix of a hidden block matches nothing (criterion 5)", () => {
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
  const s2EntryId = newEntryId();
  const b2 = boundaryEntry({
    sessionId,
    preservedUuids: [s1EntryId, e3.uuid],
    anchorUuid: s2EntryId,
    logicalParentUuid: e4.uuid,
  });
  const entries = [
    e1,
    e2,
    e3,
    e4,
    b1,
    s1,
    b2,
    summaryEntry({ parentUuid: b2.uuid, sessionId, uuid: s2EntryId }),
  ];
  const { contextTree, materialized } = matchingInputs(entries, b2);
  const hidden = new Set(
    [e3, e4].map((entry) =>
      formatTreeNodeRef({ entryId: entry.uuid, viaBoundary: b1.uuid }),
    ),
  );
  // S1 → 3@B1 is the only path, and 3@B1 is hidden: displaying B2 under S1
  // would claim the context [S1, 3, 4].
  assert.equal(
    matchPreservedList(
      contextTree,
      [s1EntryId, e3.uuid],
      true,
      materialized,
      hidden,
    ),
    undefined,
  );
});

test("an id-less assistant is its own group and settles its exclusion", () => {
  const sessionId = newSessionId();
  const idLessAssistant = (
    parentUuid: EntryId,
    content: Record<string, unknown>,
  ): SessionEntry & { uuid: EntryId } => ({
    uuid: newEntryId(),
    parentUuid,
    type: "assistant",
    sessionId,
    message: { role: "assistant", content: [content] },
  });
  const e1 = userEntry({ sessionId });
  const thinking = idLessAssistant(e1.uuid, {
    type: "thinking",
    thinking: "hm",
    signature: "sig",
  });
  const toolCall = idLessAssistant(thinking.uuid, {
    type: "tool_use",
    id: "call_1",
    name: "Bash",
    input: {},
  });
  const e2 = userEntry({ parentUuid: toolCall.uuid, sessionId });
  const entries = [e1, thinking, toolCall, e2];
  const { excludedIds: excluded } = toContextTree(
    buildTree(entries, () => {
      throw new Error("unexpected onInvalid");
    }),
    entriesById(entries),
  );
  assert.deepEqual([...excluded].sort(), [thinking.uuid, toolCall.uuid].sort());
});

test("excluded entries are skipped on both sides", () => {
  const sessionId = newSessionId();
  const e1 = userEntry({ sessionId });
  const e2 = assistantEntry({ parentUuid: e1.uuid, sessionId });
  // A thinking-only turn between 2 and 3: no accepted list can contain it.
  const thinking = thinkingEntry({
    parentUuid: e2.uuid,
    sessionId,
    apiMessageId: "msg_t",
  });
  const e3 = userEntry({ parentUuid: thinking.uuid, sessionId });
  const e4 = assistantEntry({ parentUuid: e3.uuid, sessionId });
  const sEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [thinking.uuid, e3.uuid, e4.uuid],
    anchorUuid: sEntryId,
    logicalParentUuid: e4.uuid,
  });
  const entries = [
    e1,
    e2,
    thinking,
    e3,
    e4,
    boundary,
    summaryEntry({ parentUuid: boundary.uuid, sessionId, uuid: sEntryId }),
  ];
  const { contextTree, materialized } = matchingInputs(entries, boundary);
  assert.ok(contextTree.excludedIds.has(thinking.uuid));
  // The native list names `thinking`: skipped, the match is 3 → 4.
  assert.deepEqual(
    matchPreservedList(
      contextTree,
      [thinking.uuid, e3.uuid, e4.uuid],
      true,
      materialized,
      new Set(),
    ),
    { branchPoint: e4.uuid, remainderFrom: 3 },
  );
  // A normalized list omits `thinking`: 3's predecessor skips it on the tree side,
  // so [1, 2, 3, 4] is a pure rewind under the strict rule too.
  assert.deepEqual(
    matchPreservedList(
      contextTree,
      [e1.uuid, e2.uuid, e3.uuid, e4.uuid],
      false,
      materialized,
      new Set(),
    ),
    { branchPoint: e4.uuid, remainderFrom: 4 },
  );
});

// --- rolling builder ----------------------------------------------------------

test("lastAssistantOn: the last non-excluded, non-sidechain assistant on the context; push after finish throws", () => {
  const sessionId = newSessionId();
  const usage = { input_tokens: 10, output_tokens: 2 };
  const e1 = userEntry({ sessionId });
  const a1: SessionEntry & { uuid: EntryId } = {
    ...assistantEntry({ parentUuid: e1.uuid, sessionId }),
    message: {
      role: "assistant",
      id: "msg_a1",
      content: [],
      usage,
      model: "m1",
    },
  };
  const side: SessionEntry & { uuid: EntryId } = {
    ...assistantEntry({ parentUuid: a1.uuid, sessionId }),
    isSidechain: true,
    message: { role: "assistant", id: "msg_side", content: [], model: "m2" },
  };
  // A dead call (no result ever): excluded once its group ends.
  const dead = callEntry({
    parentUuid: side.uuid,
    sessionId,
    apiMessageId: "msg_dead",
    callId: "call_dead",
    timestamp: "t1",
  });
  const e2 = userEntry({ parentUuid: dead.uuid, sessionId });
  const entries = [e1, a1, side, dead, e2];
  const byEntryId = entriesById(entries);
  const session = new SessionTreeBuilder(() => {});
  const context = new ContextTreeBuilder(session, byEntryId);
  session.pushAll(entries);
  context.push();
  assert.deepEqual(context.lastAssistantOn({ entryId: e2.uuid }), {
    usage: {
      input_tokens: 10,
      output_tokens: 2,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    model: "m1",
  });
  assert.equal(context.lastAssistantOn({ entryId: e1.uuid }), undefined);
  context.finish();
  assert.throws(() => context.push(), /push after finish/);
});
