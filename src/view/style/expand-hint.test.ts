import assert from "node:assert/strict";
import { test } from "node:test";
import { stripAnsi } from "../../core/generated/text.ts";
import { withExpandHint } from "./expand-hint.ts";

const HINT = "(ctrl+o)";

test("withExpandHint: appended to the last line when it fits", () => {
  assert.deepEqual(withExpandHint(["a", "bc"], HINT, 20, true), [
    "a",
    "bc (ctrl+o)",
  ]);
});

test("withExpandHint: a cuttable last line is cut to make room", () => {
  assert.deepEqual(
    withExpandHint(["abcdefghij"], HINT, 15, true).map(stripAnsi),
    ["abcde… (ctrl+o)"],
  );
});

test("withExpandHint: conversation text keeps its line; the hint is cut", () => {
  assert.deepEqual(
    withExpandHint(["abcdefghij"], HINT, 15, false).map(stripAnsi),
    ["abcdefghij (ct…"],
  );
});

test("withExpandHint: conversation text too wide for any hint drops it", () => {
  assert.deepEqual(withExpandHint(["abcdefghijklm"], HINT, 15, false), [
    "abcdefghijklm",
  ]);
});

test("withExpandHint: no hint when too narrow, no hint, or no lines", () => {
  assert.deepEqual(withExpandHint(["abc"], HINT, 11, true), ["abc"]);
  assert.deepEqual(withExpandHint(["abc"], undefined, 80, true), ["abc"]);
  assert.deepEqual(withExpandHint([], HINT, 80, true), []);
});
