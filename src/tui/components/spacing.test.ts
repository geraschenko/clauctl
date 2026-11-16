import assert from "node:assert/strict";
import { test } from "node:test";
import { joinBlocks, spacedBlock } from "./spacing.ts";

test("spacedBlock: a blank line above and below; no lines stay none", () => {
  assert.deepEqual(spacedBlock(["a"]), ["", "a", ""]);
  assert.deepEqual(spacedBlock([]), []);
});

test("joinBlocks: one blank line where two spaced blocks meet; unspaced neighbours touch", () => {
  assert.deepEqual(
    joinBlocks([["a"], ["b"], spacedBlock(["c"]), spacedBlock(["d"]), ["e"]]),
    ["a", "b", "", "c", "", "d", "", "e"],
  );
});

test("joinBlocks: a block's own blank lines are never merged", () => {
  assert.deepEqual(joinBlocks([spacedBlock(["a", "", "", "b"]), ["c"]]), [
    "",
    "a",
    "",
    "",
    "b",
    "",
    "c",
  ]);
});

test("joinBlocks: an empty block splits nothing; the edges keep their blank lines", () => {
  assert.deepEqual(joinBlocks([spacedBlock(["a"]), [], spacedBlock(["b"])]), [
    "",
    "a",
    "",
    "b",
    "",
  ]);
  assert.deepEqual(joinBlocks([]), []);
});
