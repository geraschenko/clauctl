import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COLLAPSED_TEXT_LINES,
  markdownTextView,
  plainTextView,
  thinkingView,
} from "./text-view.ts";
import { renderingBody } from "./view-rendering.ts";

const CONTEXT = { maxChars: 80 };

test("text views: one-line prefix, collapsed source lines, expanded in full", () => {
  const lines = Array.from(
    { length: COLLAPSED_TEXT_LINES + 2 },
    (_, i) => `l${i}`,
  );
  const text = lines.join("\n");
  assert.deepEqual(markdownTextView.render(text, "one-line", CONTEXT), {
    level: "one-line",
    header: lines.join(" "),
    nextLevelShowsMore: true,
  });
  assert.deepEqual(markdownTextView.render(text, "collapsed", CONTEXT), {
    level: "collapsed",
    header: undefined,
    body: [
      {
        text: lines.slice(0, COLLAPSED_TEXT_LINES).join("\n"),
        kind: "markdown",
        isConversation: true,
      },
    ],
    nextLevelShowsMore: true,
  });
  assert.deepEqual(thinkingView.render(text, "expanded", CONTEXT), {
    level: "expanded",
    header: undefined,
    body: [{ text, kind: "thinking", isConversation: true }],
  });
  // Text within the collapsed bound: collapsed already shows it all.
  const withinBound = plainTextView.render("a\nb", "collapsed", CONTEXT);
  assert.ok(withinBound.level === "collapsed");
  assert.equal(withinBound.nextLevelShowsMore, false);
  assert.deepEqual(
    renderingBody(plainTextView.render("  ", "expanded", CONTEXT)),
    [],
  );
});
