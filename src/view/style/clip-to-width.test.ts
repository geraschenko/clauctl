import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { stripAnsi } from "../../core/generated/text.ts";
import { oneLineClip } from "./clip-to-width.ts";

/** claude's /compact output as its transcript stores it under FORCE_COLOR. */
const STYLED =
  "\u001b[2mCompacted PreCompact [hook] completed successfully\u001b[22m";

test("oneLineClip: a styled line is cut at its visible width, escapes whole", () => {
  const clipped = oneLineClip(STYLED, 20);
  assert.equal(visibleWidth(clipped), 20);
  assert.equal(stripAnsi(clipped), "Compacted PreCompac…");
  assert.ok(clipped.startsWith("\u001b[2m"));
  // Every escape left in the line is complete.
  assert.equal(
    stripAnsi(clipped).includes("\u001b"),
    false,
    JSON.stringify(clipped),
  );
});

test("oneLineClip: a styled line that fits is kept whole, uncut", () => {
  const short = "\u001b[2mCompacted \u001b[22m";
  assert.equal(oneLineClip(short, 20), short);
});

test("oneLineClip: a styled line shows what its plain text shows", () => {
  for (const width of [5, 20, 49, 50, 80]) {
    assert.equal(
      stripAnsi(oneLineClip(STYLED, width)),
      oneLineClip(stripAnsi(STYLED), width),
      `width ${width}`,
    );
  }
});
