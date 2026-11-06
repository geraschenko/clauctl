import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_STYLE } from "../style/index.ts";
import {
  COLLAPSED_TEXT_LINES,
  markdownTextView,
  plainTextView,
  thinkingView,
} from "./text-view.ts";
import type { TextViewContext } from "./element-rendering.ts";

const CONTEXT: TextViewContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};
/** The context with an expand hint: it shows where the next level shows
 *  more. */
const HINTED: TextViewContext = { ...CONTEXT, expandHint: "[more]" };

test("text views: one-line prefix, collapsed source lines, expanded in full", () => {
  const lines = Array.from(
    { length: COLLAPSED_TEXT_LINES + 2 },
    (_, i) => `l${i}`,
  );
  const text = lines.join("\n");
  assert.deepEqual(markdownTextView.render(text, "one-line", HINTED), {
    level: "one-line",
    lines: [`${lines.join(" ")} [more]`],
  });
  assert.deepEqual(markdownTextView.render(text, "collapsed", CONTEXT), {
    level: "collapsed",
    lines: lines.slice(0, COLLAPSED_TEXT_LINES),
  });
  assert.deepEqual(thinkingView.render(text, "expanded", CONTEXT), {
    level: "expanded",
    lines,
  });
  // Collapsed cuts the text: the next level shows more.
  const collapsed = markdownTextView.render(text, "collapsed", HINTED);
  assert.ok(collapsed.level === "collapsed");
  assert.equal(collapsed.lines.at(-1), `l${COLLAPSED_TEXT_LINES - 1} [more]`);
  // Text within the collapsed bound: collapsed already shows it all.
  assert.deepEqual(plainTextView.render("a\nb", "collapsed", HINTED), {
    level: "collapsed",
    lines: ["a", "b"],
  });
  assert.deepEqual(plainTextView.render("  ", "expanded", CONTEXT), {
    level: "expanded",
    lines: [],
  });
});
