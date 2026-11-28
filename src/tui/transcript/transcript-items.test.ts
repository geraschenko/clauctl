import { entryIdN } from "../../core/id-fixtures.ts";
import type { NodeId } from "../../core/ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TranscriptItem } from "./transcript-item.ts";
import { TranscriptItems } from "./transcript-items.ts";

/** TranscriptItems reads only `kind` and `nodeId`. */
const keyed = (nodeId: NodeId): TranscriptItem =>
  ({ kind: "plain", nodeId }) as unknown as TranscriptItem;
const unkeyed = (): TranscriptItem =>
  ({ kind: "plain" }) as unknown as TranscriptItem;
const openStream = (): TranscriptItem =>
  ({ kind: "assistant" }) as unknown as TranscriptItem;

const newItems = (): TranscriptItems =>
  new TranscriptItems(() => undefined, undefined);

function parts(items: TranscriptItems): {
  resolved: readonly TranscriptItem[];
  pending: readonly TranscriptItem[];
} {
  return { resolved: items.resolved, pending: items.pending };
}

test("a keyed item goes to its part", () => {
  const items = newItems();
  const itemA = keyed(entryIdN(1));
  const itemB = keyed(entryIdN(2));
  items.insert(itemA, null, "pending");
  items.insert(itemB, null, "resolved");
  assert.deepEqual(parts(items), { resolved: [itemB], pending: [itemA] });
});

test("an unkeyed item goes to resolved when pending is empty, behind pending otherwise", () => {
  const items = newItems();
  const first = unkeyed();
  items.insert(first, null, "pending");
  const itemA = keyed(entryIdN(1));
  items.insert(itemA, null, "pending");
  const second = unkeyed();
  items.insert(second, null, "resolved");
  assert.deepEqual(parts(items), {
    resolved: [first],
    pending: [itemA, second],
  });
});

test("an open stream's item goes to pending", () => {
  const items = newItems();
  const stream = openStream();
  items.insert(stream, null, "resolved");
  assert.deepEqual(parts(items), { resolved: [], pending: [stream] });
});

test("before: in the target list inserts ahead; elsewhere or absent appends", () => {
  const items = newItems();
  const stream = openStream();
  const itemR = keyed(entryIdN(3));
  items.insert(stream, null, "pending");
  items.insert(itemR, null, "resolved");
  const ahead = keyed(entryIdN(4));
  items.insert(ahead, null, "pending", stream);
  const otherList = keyed(entryIdN(5));
  items.insert(otherList, null, "resolved", stream);
  const absent = keyed(entryIdN(6));
  items.insert(absent, null, "pending", keyed(entryIdN(7)));
  assert.deepEqual(parts(items), {
    resolved: [itemR, otherList],
    pending: [ahead, stream, absent],
  });
});

test("topLevel: resolved, then pending", () => {
  const items = newItems();
  const itemR = keyed(entryIdN(3));
  const itemP = keyed(entryIdN(8));
  items.insert(itemP, null, "pending");
  items.insert(itemR, null, "resolved");
  assert.deepEqual(items.topLevelItems(), [itemR, itemP]);
});

test("resolveThrough moves through the last item sharing the uuid and the unkeyed items after it, stopping at a keyed item", () => {
  const items = newItems();
  const a1 = keyed(entryIdN(1));
  const a2 = keyed(entryIdN(1));
  const banner = unkeyed();
  const itemB = keyed(entryIdN(2));
  items.insert(a1, null, "pending");
  items.insert(a2, null, "pending");
  items.insert(banner, null, "pending");
  items.insert(itemB, null, "pending");
  items.resolveThrough(entryIdN(1));
  assert.deepEqual(parts(items), {
    resolved: [a1, a2, banner],
    pending: [itemB],
  });
});

test("resolveThrough stops at an open stream", () => {
  const items = newItems();
  const itemA = keyed(entryIdN(1));
  const stream = openStream();
  items.insert(itemA, null, "pending");
  items.insert(stream, null, "pending");
  const banner = unkeyed();
  items.insert(banner, null, "pending");
  items.resolveThrough(entryIdN(1));
  assert.deepEqual(parts(items), {
    resolved: [itemA],
    pending: [stream, banner],
  });
});

test("resolveThrough an unknown uuid is a no-op", () => {
  const items = newItems();
  const itemA = keyed(entryIdN(1));
  items.insert(itemA, null, "pending");
  items.resolveThrough(entryIdN(2));
  assert.deepEqual(parts(items), { resolved: [], pending: [itemA] });
});

test("remove of an absent item is a no-op", () => {
  const items = newItems();
  const itemA = keyed(entryIdN(1));
  items.insert(itemA, null, "pending");
  items.remove(keyed(entryIdN(1)));
  assert.deepEqual(parts(items), { resolved: [], pending: [itemA] });
});

test("remove of a non-head item resolves nothing", () => {
  const items = newItems();
  const itemA = keyed(entryIdN(1));
  const stream = openStream();
  const banner = unkeyed();
  items.insert(itemA, null, "pending");
  items.insert(stream, null, "pending");
  items.insert(banner, null, "pending");
  items.remove(stream);
  assert.deepEqual(parts(items), { resolved: [], pending: [itemA, banner] });
});

test("remove of the head resolves the unkeyed items behind it, stopping at an open stream", () => {
  const items = newItems();
  const stream = openStream();
  const banner = unkeyed();
  const later = openStream();
  const trailing = unkeyed();
  items.insert(stream, null, "pending");
  items.insert(banner, null, "pending");
  items.insert(later, null, "pending");
  items.insert(trailing, null, "pending");
  items.remove(stream);
  assert.deepEqual(parts(items), {
    resolved: [banner],
    pending: [later, trailing],
  });
});

test("clear empties both parts", () => {
  const items = newItems();
  items.insert(keyed(entryIdN(3)), null, "resolved");
  items.insert(keyed(entryIdN(8)), null, "pending");
  items.clear();
  assert.deepEqual(parts(items), { resolved: [], pending: [] });
});
