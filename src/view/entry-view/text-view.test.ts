import assert from "node:assert/strict";
import { test } from "node:test";
import { COLLAPSED_TEXT_LINES, textRendering } from "./text-view.ts";

const CONTEXT = { maxChars: 80 };

test("textRendering: one-line prefix, collapsed source lines, expanded in full", () => {
  const lines = Array.from(
    { length: COLLAPSED_TEXT_LINES + 2 },
    (_, i) => `l${i}`,
  );
  const text = lines.join("\n");
  assert.deepEqual(textRendering(text, "markdown", "one-line", CONTEXT), {
    header: lines.join(" "),
    body: [],
    nextLevelShowsMore: true,
  });
  assert.deepEqual(textRendering(text, "markdown", "collapsed", CONTEXT), {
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
  assert.deepEqual(textRendering(text, "thinking", "expanded", CONTEXT), {
    header: undefined,
    body: [{ text, kind: "thinking", isConversation: true }],
    nextLevelShowsMore: false,
  });
  // Text within the collapsed bound: collapsed already shows it all.
  assert.equal(
    textRendering("a\nb", "plain", "collapsed", CONTEXT).nextLevelShowsMore,
    false,
  );
  assert.deepEqual(textRendering("  ", "plain", "expanded", CONTEXT).body, []);
});
