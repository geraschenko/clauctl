import { testEntryId } from "../id-fixtures.ts";
import type { EntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "./file.ts";
import {
  entryThinkingSeconds,
  timestampMs,
  secondsSince,
  trackTimestamps,
} from "./record-time.ts";

const PARENT = testEntryId("00000000-0000-0000-0000-000000000001");
const CHILD = testEntryId("00000000-0000-0000-0000-000000000002");

test("timestampMs parses an ISO timestamp, else undefined", () => {
  assert.equal(
    timestampMs("2026-01-01T00:00:01.500Z"),
    Date.UTC(2026, 0, 1, 0, 0, 1, 500),
  );
  assert.equal(timestampMs(undefined), undefined);
  assert.equal(timestampMs(7), undefined);
  assert.equal(timestampMs("not a date"), undefined);
});

test("secondsSince is undefined when either end is unknown or the clock ran back", () => {
  assert.equal(secondsSince(1000, 3500), 2.5);
  assert.equal(secondsSince(1000, 1000), 0);
  assert.equal(secondsSince(undefined, 1000), undefined);
  assert.equal(secondsSince(1000, undefined), undefined);
  assert.equal(secondsSince(2000, 1000), undefined);
});

test("entryThinkingSeconds measures from the parent's timestamp", () => {
  const timestampMsOf = (uuid: string): number | undefined =>
    uuid === PARENT ? Date.UTC(2026, 0, 1) : undefined;
  const child = (parentUuid: EntryId | null | undefined): SessionEntry => ({
    uuid: CHILD,
    parentUuid,
    timestamp: "2026-01-01T00:00:04Z",
  });
  assert.equal(entryThinkingSeconds(child(PARENT), timestampMsOf), 4);
  assert.equal(entryThinkingSeconds(child(CHILD), timestampMsOf), undefined);
  assert.equal(entryThinkingSeconds(child(null), timestampMsOf), undefined);
  assert.equal(
    entryThinkingSeconds(child(undefined), timestampMsOf),
    undefined,
  );
});

test("trackTimestamps keeps the first timestamp per uuid", () => {
  const timestampMsByUuid = new Map<string, number>();
  trackTimestamps(
    { uuid: PARENT, timestamp: "2026-01-01T00:00:01Z" },
    timestampMsByUuid,
  );
  trackTimestamps(
    { uuid: PARENT, timestamp: "2026-01-01T00:00:09Z" },
    timestampMsByUuid,
  );
  trackTimestamps({ uuid: CHILD }, timestampMsByUuid);
  trackTimestamps({ timestamp: "2026-01-01T00:00:02Z" }, timestampMsByUuid);
  assert.deepEqual(
    [...timestampMsByUuid],
    [[PARENT, Date.UTC(2026, 0, 1, 0, 0, 1)]],
  );
});
