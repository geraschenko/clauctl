import { testEntryId } from "./id-fixtures.ts";
import {
  displayUuid,
  isUuidPrefix,
  parseUuidPrefixFlag,
  resolveEntryIdPrefix,
  type EntryId,
} from "./ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageError } from "./generated/util.ts";

const ENTRY_ID_A = testEntryId("11111111-2222-3333-4444-555555555555");
const ENTRY_ID_B = testEntryId("11111111-aaaa-bbbb-cccc-dddddddddddd");
const SESSION = new Set<EntryId>([ENTRY_ID_A, ENTRY_ID_B]);

test("isUuidPrefix accepts every truncation of a uuid and nothing else", () => {
  for (let length = 1; length <= ENTRY_ID_A.length; length++) {
    assert.ok(isUuidPrefix(ENTRY_ID_A.slice(0, length)), `length ${length}`);
  }
  assert.ok(isUuidPrefix(ENTRY_ID_A.toUpperCase()));
  for (const bad of [
    "",
    "-", // dash where a hex digit belongs
    "11111111x", // non-hex character
    "111111112", // hex digit where the dash belongs
    `${ENTRY_ID_A}5`, // longer than a uuid
    "not a uuid",
  ]) {
    assert.ok(!isUuidPrefix(bad), JSON.stringify(bad));
  }
});

test("parseUuidPrefixFlag passes prefixes through and rejects syntax as usage", () => {
  assert.equal(parseUuidPrefixFlag("11111111-2"), "11111111-2");
  assert.equal(parseUuidPrefixFlag(ENTRY_ID_A), ENTRY_ID_A);
  assert.throws(() => parseUuidPrefixFlag("zz"), UsageError);
});

test("resolveEntryIdPrefix resolves a unique prefix to the full uuid", () => {
  assert.equal(resolveEntryIdPrefix("11111111-2", SESSION), ENTRY_ID_A);
  assert.equal(resolveEntryIdPrefix("11111111-a", SESSION), ENTRY_ID_B);
  assert.equal(resolveEntryIdPrefix(ENTRY_ID_A, SESSION), ENTRY_ID_A);
});

test("resolveEntryIdPrefix matches case-insensitively", () => {
  assert.equal(resolveEntryIdPrefix("11111111-A", SESSION), ENTRY_ID_B);
});

test("an ambiguous prefix errors listing every candidate", () => {
  assert.throws(
    () => resolveEntryIdPrefix("11111111", SESSION),
    (error: Error) =>
      /ambiguous entry uuid prefix '11111111'/.test(error.message) &&
      error.message.includes(ENTRY_ID_A) &&
      error.message.includes(ENTRY_ID_B),
  );
});

test("a matchless prefix errors naming the input", () => {
  assert.throws(
    () => resolveEntryIdPrefix("99", SESSION),
    /no session entry uuid matches '99'/,
  );
});

test("displayUuid is the 8-character prefix", () => {
  assert.equal(displayUuid(ENTRY_ID_A), "11111111");
});
