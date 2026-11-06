import assert from "node:assert/strict";
import { test } from "node:test";
import { blockTextLines } from "./block-text-lines.ts";

test("blockTextLines: a wrapped line's continuations keep its leading whitespace", () => {
  assert.deepEqual(
    blockTextLines("· Q\n → A\n   one two three four", 16, "wrap").lines,
    ["· Q", " → A", "   one two three", "   four"],
  );
});

test("blockTextLines: a cut plain line gets no styling bytes", () => {
  assert.deepEqual(blockTextLines("  abcdefgh\nok", 6, "truncate"), {
    lines: ["  abc…", "ok"],
    didCut: true,
  });
});
