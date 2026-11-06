import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_STYLE } from "../style/index.ts";
import { userTurnPartView } from "./user-turn-part-view.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "./element-rendering.ts";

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
  assert.deepEqual(userTurnPartView.render(part, "one-line", narrow), {
    level: "one-line",
    lines: ["/spec one t…"],
  });
  assert.deepEqual(userTurnPartView.render(part, "expanded", narrow), {
    level: "expanded",
    lines: ["/spec one", "two three", "four"],
  });
});

test("userTurnPartView: short commands are one line at every level, output collapses", () => {
  const commandRenderings: Record<
    "one-line" | "collapsed" | "expanded",
    ElementRendering
  > = {
    "one-line": { level: "one-line", lines: ["/compact now"] },
    collapsed: { level: "collapsed", lines: ["/compact now"] },
    expanded: { level: "expanded", lines: ["/compact now"] },
  };
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      userTurnPartView.render(
        { kind: "slashCommand", command: "/compact", args: "now" },
        level,
        HINTED,
      ),
      commandRenderings[level],
    );
  }
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashInput", command: "ls" },
      "expanded",
      CONTEXT,
    ),
    { level: "expanded", lines: ["! ls"] },
  );
  const output = { kind: "slashCommandOutput", text: "a\nb" } as const;
  assert.deepEqual(userTurnPartView.render(output, "collapsed", HINTED), {
    level: "collapsed",
    lines: ["2 lines [more]"],
  });
  assert.deepEqual(userTurnPartView.render(output, "expanded", HINTED), {
    level: "expanded",
    lines: ["a", "b"],
  });
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashOutput", stdout: "", stderr: " " },
      "expanded",
      CONTEXT,
    ),
    { level: "expanded", lines: ["(no output)"] },
  );
});
