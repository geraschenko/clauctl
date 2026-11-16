import assert from "node:assert/strict";
import type { UUID } from "node:crypto";
import { test } from "node:test";
import type { TranscriptItem } from "./transcript-item.ts";
import { TranscriptItems } from "./transcript-items.ts";

/** TranscriptItems reads only `kind` and `uuid`. */
const keyed = (uuid: string): TranscriptItem =>
  ({ kind: "plain", uuid }) as unknown as TranscriptItem;
const unkeyed = (): TranscriptItem =>
  ({ kind: "plain" }) as unknown as TranscriptItem;
const openStream = (): TranscriptItem =>
  ({ kind: "assistant" }) as unknown as TranscriptItem;

const uuid = (value: string): UUID => value as UUID;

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
  const a = keyed("a");
  const b = keyed("b");
  items.insert(a, null, "pending");
  items.insert(b, null, "resolved");
  assert.deepEqual(parts(items), { resolved: [b], pending: [a] });
});

test("an unkeyed item goes to resolved when pending is empty, behind pending otherwise", () => {
  const items = newItems();
  const first = unkeyed();
  items.insert(first, null, "pending");
  const a = keyed("a");
  items.insert(a, null, "pending");
  const second = unkeyed();
  items.insert(second, null, "resolved");
  assert.deepEqual(parts(items), { resolved: [first], pending: [a, second] });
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
  const r = keyed("r");
  items.insert(stream, null, "pending");
  items.insert(r, null, "resolved");
  const ahead = keyed("x");
  items.insert(ahead, null, "pending", stream);
  const otherList = keyed("y");
  items.insert(otherList, null, "resolved", stream);
  const absent = keyed("z");
  items.insert(absent, null, "pending", keyed("missing"));
  assert.deepEqual(parts(items), {
    resolved: [r, otherList],
    pending: [ahead, stream, absent],
  });
});

test("topLevel: resolved, then pending", () => {
  const items = newItems();
  const r = keyed("r");
  const p = keyed("p");
  items.insert(p, null, "pending");
  items.insert(r, null, "resolved");
  assert.deepEqual(items.topLevelItems(), [r, p]);
});

test("resolveThrough moves through the last item sharing the uuid and the unkeyed items after it, stopping at a keyed item", () => {
  const items = newItems();
  const a1 = keyed("a");
  const a2 = keyed("a");
  const banner = unkeyed();
  const b = keyed("b");
  items.insert(a1, null, "pending");
  items.insert(a2, null, "pending");
  items.insert(banner, null, "pending");
  items.insert(b, null, "pending");
  items.resolveThrough(uuid("a"));
  assert.deepEqual(parts(items), { resolved: [a1, a2, banner], pending: [b] });
});

test("resolveThrough stops at an open stream", () => {
  const items = newItems();
  const a = keyed("a");
  const stream = openStream();
  items.insert(a, null, "pending");
  items.insert(stream, null, "pending");
  const banner = unkeyed();
  items.insert(banner, null, "pending");
  items.resolveThrough(uuid("a"));
  assert.deepEqual(parts(items), { resolved: [a], pending: [stream, banner] });
});

test("resolveThrough an unknown uuid is a no-op", () => {
  const items = newItems();
  const a = keyed("a");
  items.insert(a, null, "pending");
  items.resolveThrough(uuid("b"));
  assert.deepEqual(parts(items), { resolved: [], pending: [a] });
});

test("remove of an absent item is a no-op", () => {
  const items = newItems();
  const a = keyed("a");
  items.insert(a, null, "pending");
  items.remove(keyed("a"));
  assert.deepEqual(parts(items), { resolved: [], pending: [a] });
});

test("remove of a non-head item resolves nothing", () => {
  const items = newItems();
  const a = keyed("a");
  const stream = openStream();
  const banner = unkeyed();
  items.insert(a, null, "pending");
  items.insert(stream, null, "pending");
  items.insert(banner, null, "pending");
  items.remove(stream);
  assert.deepEqual(parts(items), { resolved: [], pending: [a, banner] });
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
  items.insert(keyed("r"), null, "resolved");
  items.insert(keyed("p"), null, "pending");
  items.clear();
  assert.deepEqual(parts(items), { resolved: [], pending: [] });
});
