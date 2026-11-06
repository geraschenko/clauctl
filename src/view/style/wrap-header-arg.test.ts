import assert from "node:assert/strict";
import { test } from "node:test";
import { wrapHeaderArg } from "./wrap-header-arg.ts";

test("wrapHeaderArg: word wrap, embedded newlines, truncation flag", () => {
  assert.deepEqual(wrapHeaderArg("ls -la)", 80, 74, 2), {
    lines: ["ls -la)"],
    truncated: false,
  });
  // Wraps at whitespace onto the continuation capacity.
  assert.deepEqual(wrapHeaderArg("echo one two)", 8, 74, 2), {
    lines: ["echo one", "two)"],
    truncated: false,
  });
  // Embedded newlines break lines; content beyond maxLines reports truncated.
  assert.deepEqual(wrapHeaderArg("a\nb\nc)", 80, 74, 2), {
    lines: ["a", "b"],
    truncated: true,
  });
  // A word longer than the line hard-breaks.
  assert.deepEqual(wrapHeaderArg("abcdefgh)", 4, 4, 3), {
    lines: ["abcd", "efgh", ")"],
    truncated: false,
  });
});

test("wrapHeaderArg: measures display columns, breaks only between graphemes", () => {
  // Wide chars take two columns each. "日本語です": Japanese, "it is
  // Japanese".
  assert.deepEqual(wrapHeaderArg("日本語です", 4, 4, 5), {
    lines: ["日本", "語で", "す"],
    truncated: false,
  });
  // A grapheme wider than the line still advances, whole. "👍🏽": thumbs-up
  // emoji plus a skin-tone modifier, two code points in one grapheme.
  assert.deepEqual(wrapHeaderArg("👍🏽x", 1, 1, 5), {
    lines: ["👍🏽", "x"],
    truncated: false,
  });
});
