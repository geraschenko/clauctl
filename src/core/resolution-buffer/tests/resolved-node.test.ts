/** `resolvedNodeEntry` and `resolvedNodeEvents` over each variant. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { entryIdN } from "../../id-fixtures.ts";
import {
  announcedA,
  assistantQuery,
  contextChanged,
  entryEvent,
} from "../../agent-state/agent-event-fixtures.ts";
import { resolvedNodeEntry, resolvedNodeEvents } from "../resolved-node.ts";
import { assistantEntry } from "../../session/entry-fixtures.ts";

const entry = assistantEntry({ uuid: entryIdN(1), text: "t1" });
const query = assistantQuery(1);
const state = announcedA;

test("a history node gives its entry and no events", () => {
  const resolvedNode = { kind: "history", entry } as const;
  assert.equal(resolvedNodeEntry(resolvedNode), entry);
  assert.deepEqual(resolvedNodeEvents(resolvedNode), []);
});

test("a pendingAtSeed node gives its history entry, else its session event's entry, and the events it holds", () => {
  const id = entryIdN(1);
  const held = {
    kind: "pendingAtSeed",
    id,
    historyEntry: entry,
    queryEvent: query,
    state,
  } as const;
  assert.equal(resolvedNodeEntry(held), entry);
  assert.deepEqual(resolvedNodeEvents(held), [query]);
  const sessionEvent = entryEvent(entry);
  const arrived = { kind: "pendingAtSeed", id, sessionEvent, state } as const;
  assert.equal(resolvedNodeEntry(arrived), entry);
  assert.deepEqual(resolvedNodeEvents(arrived), [sessionEvent]);
  const unidentified = { kind: "pendingAtSeed", id, state } as const;
  assert.equal(resolvedNodeEntry(unidentified), undefined);
  assert.deepEqual(resolvedNodeEvents(unidentified), []);
});

test("a subscription node gives the entry of a sessionEntry session event, and its events query first", () => {
  const id = entryIdN(1);
  const sessionEvent = entryEvent(entry);
  const twins = {
    kind: "subscription",
    id,
    sessionEvent,
    queryEvent: query,
    state,
  } as const;
  assert.equal(resolvedNodeEntry(twins), entry);
  assert.deepEqual(resolvedNodeEvents(twins), [query, sessionEvent]);
  const changed = {
    kind: "subscription",
    id: entryIdN(91),
    sessionEvent: contextChanged(1, 91),
    state,
  } as const;
  assert.equal(resolvedNodeEntry(changed), undefined);
});
