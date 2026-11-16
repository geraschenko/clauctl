import assert from "node:assert/strict";
import { test } from "node:test";
import { stripAnsi } from "../../core/generated/text.ts";
import { PLAIN_STYLE } from "../style/index.ts";
import {
  COLLAPSED_TEXT_LINES,
  markdownTextView,
  plainTextView,
} from "./text-view.ts";
import type { PresentationContext } from "./presentation-context.ts";

const CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};
/** The context with an expand hint: it shows where the next level shows
 *  more. */
const HINTED: PresentationContext = { ...CONTEXT, expandHint: "[more]" };

test("text views: one-line prefix, collapsed source lines, expanded in full", () => {
  const lines = Array.from(
    { length: COLLAPSED_TEXT_LINES + 2 },
    (_, i) => `l${i}`,
  );
  const text = lines.join("\n");
  assert.deepEqual(markdownTextView.render(text, "one-line", HINTED), [
    `${lines.join(" ")} [more]`,
  ]);
  assert.deepEqual(
    markdownTextView.render(text, "collapsed", CONTEXT),
    lines.slice(0, COLLAPSED_TEXT_LINES),
  );
  // Collapsed cuts the text: the next level shows more.
  assert.equal(
    markdownTextView.render(text, "collapsed", HINTED).at(-1),
    `l${COLLAPSED_TEXT_LINES - 1} [more]`,
  );
  // Text within the collapsed bound: collapsed already shows it all.
  assert.deepEqual(plainTextView.render("a\nb", "collapsed", HINTED), [
    "a",
    "b",
  ]);
  assert.deepEqual(plainTextView.render("  ", "expanded", CONTEXT), []);
});

test("text views: beside conversation text the hint is cut, never the text", () => {
  const text = Array.from(
    { length: COLLAPSED_TEXT_LINES + 1 },
    () => "abcdef",
  ).join("\n");
  const at = (width: number): string =>
    stripAnsi(
      plainTextView.render(text, "collapsed", { ...HINTED, width }).at(-1) ??
        "",
    );
  assert.equal(at(10), "abcdef [m…");
  assert.equal(at(8), "abcdef");
});
