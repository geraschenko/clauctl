/**
 * Examples from docs/specs/context-tree.md. The property test of success
 * criterion 1 (contextAt ≡ loadedContext at settled prefixes) lives in
 * src/loader-oracle/context-check.test.ts.
 */

import assert from "node:assert/strict";
import { randomUUID, type UUID } from "node:crypto";
import { test } from "node:test";
import {
  entriesByUuid,
  type SessionEntry,
  type UuidEntry,
} from "../session/file.ts";
import { buildTree, SessionTreeBuilder } from "./build-tree.ts";
import {
  ContextTreeBuilder,
  matchPreservedList,
  toContextTree,
} from "./context-tree.ts";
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
} from "./session-entry-fixtures.ts";
import { formatTreeNodeRef } from "./nodes.ts";

const uuid = (): UUID => randomUUID();

test("tail rows under a group row stay in the group: the context is linear in file order", () => {
  const { entries: groupEntries, next } = skillTailFixture();
  const entries = [...groupEntries, next];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesByUuid(entries),
  );
  assert.deepEqual(contextTree.excluded, new Set());
  assert.deepEqual(
    contextTree.contextAt({ uuid: entries.at(-1)!.uuid }),
    entries.map((entry) => ({ uuid: entry.uuid })),
  );
});

// Session ba00041e's refusal (docs/session-views.md, display-only rows): the
// rows stay inline in the parent map the display tree reads, the context
// skips them, and a rewind to either lands on the call's context.
test("a refusal under a call is display-only: inline in the group, absent from every context", () => {
  const sid = uuid();
  const prompt = userEntry(null, sid);
  const call = callEntry(prompt.uuid, sid, "msg_refused", "toolu_R", "T1");
  const refusal: UuidEntry = {
    ...systemEntry(call.uuid, sid),
    subtype: "model_refusal_no_fallback",
  };
  const apiError = assistantEntry(refusal.uuid, sid);
  const result = resultEntry(call, sid, "T2");
  const entries = [prompt, call, refusal, apiError, result];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesByUuid(entries),
  );
  const contextUuidsAt = (at: UUID): UUID[] =>
    contextTree.contextAt({ uuid: at }).map((ref) => ref.uuid);
  assert.equal(
    contextTree.parentMap.get(formatTreeNodeRef({ uuid: result.uuid })),
    formatTreeNodeRef({ uuid: apiError.uuid }),
  );
  assert.deepEqual(contextUuidsAt(result.uuid), [
    prompt.uuid,
    call.uuid,
    result.uuid,
  ]);
  assert.deepEqual(contextUuidsAt(apiError.uuid), [prompt.uuid, call.uuid]);
  assert.deepEqual(contextUuidsAt(refusal.uuid), [prompt.uuid, call.uuid]);
});

// --- leaf --------------------------------------------------------------------

function leafOf(
  entries: SessionEntry[],
): ReturnType<typeof toContextTree>["leaf"] {
  return toContextTree(
    buildTree(entries, () => {}),
    entriesByUuid(entries),
  ).leaf;
}

test("leaf: a bare wipe is null; up_to lands on the last preserved relinked row; from-shape on the summary", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const wipe = boundaryEntry({ sessionId: sid, uuids: [], anchor: "own" });
  assert.equal(leafOf([e1, e2, wipe]), null);

  const sUuid = uuid();
  const upTo = boundaryEntry({
    sessionId: sid,
    uuids: [e1.uuid, e2.uuid],
    anchor: sUuid,
    logicalParentUuid: e2.uuid,
  });
  const s = summaryEntry(upTo.uuid, sid, sUuid);
  assert.deepEqual(leafOf([e1, e2, upTo, s]), {
    uuid: e2.uuid,
    viaBoundary: upTo.uuid,
  });

  const from = boundaryEntry({
    sessionId: sid,
    uuids: [e1.uuid, e2.uuid],
    anchor: "own",
    logicalParentUuid: e2.uuid,
  });
  const t = summaryEntry(from.uuid, sid);
  assert.deepEqual(leafOf([e1, e2, from, t]), { uuid: t.uuid });
});

test("leaf: a trailing system entry is the leaf, and its context is the whole chain", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const d2 = systemEntry(e2.uuid, sid);
  const entries = [e1, e2, d2];
  const contextTree = toContextTree(
    buildTree(entries, () => {}),
    entriesByUuid(entries),
  );
  assert.deepEqual(contextTree.leaf, { uuid: d2.uuid });
  assert.deepEqual(
    contextTree.contextAt(contextTree.leaf!).map((ref) => ref.uuid),
    [e1.uuid, e2.uuid, d2.uuid],
  );
});

test("contextAt throws on an unknown ref", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const contextTree = toContextTree(
    buildTree([e1], () => {}),
    entriesByUuid([e1]),
  );
  assert.throws(
    () => contextTree.contextAt({ uuid: uuid() }),
    /not a context-tree occurrence/,
  );
});

// --- matching: context-tree.md's examples -------------------------------------------

/** The context tree of `entries` and the materialized set at the moment
 *  the display pass reaches `boundary` (every full-tree occurrence before
 *  its row). */
function matchingInputs(
  entries: SessionEntry[],
  boundary: SessionEntry & { uuid: UUID },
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
    contextTree: toContextTree(fullTree, entriesByUuid(entries)),
    materialized,
  };
}

test("native compact: the relaxed start rule steps 3 → 4; pure rewind onto raw 4", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const e3 = userEntry(e2.uuid, sid);
  const e4 = assistantEntry(e3.uuid, sid);
  const sUuid = uuid();
  const b = boundaryEntry({
    sessionId: sid,
    uuids: [e3.uuid, e4.uuid],
    anchor: sUuid,
    logicalParentUuid: e4.uuid,
  });
  const entries = [e1, e2, e3, e4, b, summaryEntry(b.uuid, sid, sUuid)];
  const { contextTree, materialized } = matchingInputs(entries, b);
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
  const sid = uuid();
  const chain = [userEntry(null, sid)];
  for (let index = 1; index < 8; index++) {
    const parent = chain[index - 1]!.uuid;
    chain.push(
      index % 2 === 0 ? userEntry(parent, sid) : assistantEntry(parent, sid),
    );
  }
  const [e1, e2, e3, e4, , , e7, e8] = chain as (SessionEntry & {
    uuid: UUID;
  })[];
  const preserved = [
    e1!.uuid,
    e2!.uuid,
    e3!.uuid,
    e4!.uuid,
    e7!.uuid,
    e8!.uuid,
  ];
  const b = boundaryEntry({
    sessionId: sid,
    uuids: preserved,
    anchor: "own",
    logicalParentUuid: e4!.uuid,
  });
  const entries = [...chain, b];
  const { contextTree, materialized } = matchingInputs(entries, b);
  assert.deepEqual(
    matchPreservedList(contextTree, preserved, false, materialized, new Set()),
    { branchPoint: e4!.uuid, remainderFrom: 4 },
  );
});

test("branching off a relinked row: the deepest set is the earlier boundary's visible block row", () => {
  const sid = uuid();
  const chain = [userEntry(null, sid)];
  for (let index = 1; index < 8; index++) {
    const parent = chain[index - 1]!.uuid;
    chain.push(
      index % 2 === 0 ? userEntry(parent, sid) : assistantEntry(parent, sid),
    );
  }
  const [e1, e2, e3, e4, , , e7, e8] = chain as (SessionEntry & {
    uuid: UUID;
  })[];
  const b = boundaryEntry({
    sessionId: sid,
    uuids: [e1!.uuid, e2!.uuid, e3!.uuid, e4!.uuid, e7!.uuid, e8!.uuid],
    anchor: "own",
    logicalParentUuid: e4!.uuid,
  });
  const e9 = userEntry(e8!.uuid, sid);
  const e10 = assistantEntry(e9.uuid, sid);
  const b2 = boundaryEntry({
    sessionId: sid,
    uuids: [e1!.uuid, e2!.uuid, e3!.uuid, e4!.uuid, e7!.uuid, e10.uuid],
    anchor: "own",
    logicalParentUuid: e10.uuid,
  });
  const entries = [...chain, b, e9, e10, b2];
  const { contextTree, materialized } = matchingInputs(entries, b2);
  const relinked = (entry: SessionEntry & { uuid: UUID }): string =>
    formatTreeNodeRef({ uuid: entry.uuid, viaBoundary: b.uuid });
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
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  const e3 = userEntry(e2.uuid, sid);
  const e4 = assistantEntry(e3.uuid, sid);
  const s1Uuid = uuid();
  const b1 = boundaryEntry({
    sessionId: sid,
    uuids: [e3.uuid, e4.uuid],
    anchor: s1Uuid,
    logicalParentUuid: e4.uuid,
  });
  const s1 = summaryEntry(b1.uuid, sid, s1Uuid);
  const s2Uuid = uuid();
  const b2 = boundaryEntry({
    sessionId: sid,
    uuids: [s1Uuid, e3.uuid],
    anchor: s2Uuid,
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
    summaryEntry(b2.uuid, sid, s2Uuid),
  ];
  const { contextTree, materialized } = matchingInputs(entries, b2);
  const hidden = new Set(
    [e3, e4].map((entry) =>
      formatTreeNodeRef({ uuid: entry.uuid, viaBoundary: b1.uuid }),
    ),
  );
  // S1 → 3@B1 is the only path, and 3@B1 is hidden: displaying B2 under S1
  // would claim the context [S1, 3, 4].
  assert.equal(
    matchPreservedList(
      contextTree,
      [s1Uuid, e3.uuid],
      true,
      materialized,
      hidden,
    ),
    undefined,
  );
});

test("an id-less assistant is its own group and settles its exclusion", () => {
  const sid = uuid();
  const idLessAssistant = (
    parentUuid: UUID,
    content: Record<string, unknown>,
  ): SessionEntry & { uuid: UUID } => ({
    uuid: uuid(),
    parentUuid,
    type: "assistant",
    sessionId: sid,
    message: { role: "assistant", content: [content] },
  });
  const e1 = userEntry(null, sid);
  const t = idLessAssistant(e1.uuid, {
    type: "thinking",
    thinking: "hm",
    signature: "sig",
  });
  const c = idLessAssistant(t.uuid, {
    type: "tool_use",
    id: "call_1",
    name: "Bash",
    input: {},
  });
  const e2 = userEntry(c.uuid, sid);
  const entries = [e1, t, c, e2];
  const { excluded } = toContextTree(
    buildTree(entries, () => {
      throw new Error("unexpected onInvalid");
    }),
    entriesByUuid(entries),
  );
  assert.deepEqual([...excluded].sort(), [t.uuid, c.uuid].sort());
});

test("excluded entries are skipped on both sides", () => {
  const sid = uuid();
  const e1 = userEntry(null, sid);
  const e2 = assistantEntry(e1.uuid, sid);
  // A thinking-only turn between 2 and 3: no accepted list can contain it.
  const t = thinkingEntry(e2.uuid, sid, "msg_t");
  const e3 = userEntry(t.uuid, sid);
  const e4 = assistantEntry(e3.uuid, sid);
  const sUuid = uuid();
  const b = boundaryEntry({
    sessionId: sid,
    uuids: [t.uuid, e3.uuid, e4.uuid],
    anchor: sUuid,
    logicalParentUuid: e4.uuid,
  });
  const entries = [e1, e2, t, e3, e4, b, summaryEntry(b.uuid, sid, sUuid)];
  const { contextTree, materialized } = matchingInputs(entries, b);
  assert.ok(contextTree.excluded.has(t.uuid));
  // The native list names t: skipped, the match is 3 → 4.
  assert.deepEqual(
    matchPreservedList(
      contextTree,
      [t.uuid, e3.uuid, e4.uuid],
      true,
      materialized,
      new Set(),
    ),
    { branchPoint: e4.uuid, remainderFrom: 3 },
  );
  // A normalized list omits t: 3's predecessor skips t on the tree side,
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
  const sid = uuid();
  const usage = { input_tokens: 10, output_tokens: 2 };
  const e1 = userEntry(null, sid);
  const a1: SessionEntry & { uuid: UUID } = {
    ...assistantEntry(e1.uuid, sid),
    message: {
      role: "assistant",
      id: "msg_a1",
      content: [],
      usage,
      model: "m1",
    },
  };
  const side: SessionEntry & { uuid: UUID } = {
    ...assistantEntry(a1.uuid, sid),
    isSidechain: true,
    message: { role: "assistant", id: "msg_side", content: [], model: "m2" },
  };
  // A dead call (no result ever): excluded once its group ends.
  const dead = callEntry(side.uuid, sid, "msg_dead", "call_dead", "t1");
  const e2 = userEntry(dead.uuid, sid);
  const entries = [e1, a1, side, dead, e2];
  const byUuid = entriesByUuid(entries);
  const session = new SessionTreeBuilder(() => {});
  const context = new ContextTreeBuilder(session, byUuid);
  session.pushAll(entries);
  context.push();
  assert.deepEqual(context.lastAssistantOn({ uuid: e2.uuid }), {
    usage: {
      input_tokens: 10,
      output_tokens: 2,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    model: "m1",
  });
  assert.equal(context.lastAssistantOn({ uuid: e1.uuid }), undefined);
  context.finish();
  assert.throws(() => context.push(), /push after finish/);
});
