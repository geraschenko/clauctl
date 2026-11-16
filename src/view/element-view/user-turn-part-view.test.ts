import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_STYLE } from "../style/index.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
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

test("userTurnPartView: a command's words wrap in full above one-line", () => {
  const part = {
    kind: "slashCommand",
    command: "/spec",
    args: "one two three four",
  } as const;
  const narrow = { ...HINTED, width: 12 };
  assert.deepEqual(userTurnPartView.render(part, "one-line", narrow), [
    "/spec one t…",
  ]);
  assert.deepEqual(userTurnPartView.render(part, "expanded", narrow), [
    "/spec one",
    "two three",
    "four",
  ]);
});

test("userTurnPartView: short commands are one line at every level, output collapses", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      userTurnPartView.render(
        { kind: "slashCommand", command: "/compact", args: "now" },
        level,
        HINTED,
      ),
      ["/compact now"],
    );
  }
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashInput", command: "ls" },
      "expanded",
      CONTEXT,
    ),
    ["! ls"],
  );
  const output = { kind: "slashCommandOutput", text: "a\nb" } as const;
  assert.deepEqual(userTurnPartView.render(output, "collapsed", HINTED), [
    "2 lines [more]",
  ]);
  assert.deepEqual(userTurnPartView.render(output, "expanded", HINTED), [
    "a",
    "b",
  ]);
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashOutput", stdout: "", stderr: " " },
      "expanded",
      CONTEXT,
    ),
    ["(no output)"],
  );
});
