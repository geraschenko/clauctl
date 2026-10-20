import assert from "node:assert/strict";
import { test } from "node:test";
import { userTurnPartView } from "./user-turn-part-view.ts";
import type { TextRendering } from "./view-rendering.ts";
import { renderingBody, renderingHeader } from "./view-rendering.ts";

const CONTEXT = { maxChars: 80 };

test("userTurnPartView: commands are one line at every level, output collapses", () => {
  const commandRenderings: Record<
    "one-line" | "collapsed" | "expanded",
    TextRendering
  > = {
    "one-line": {
      level: "one-line",
      header: "/compact now",
      nextLevelShowsMore: false,
    },
    collapsed: {
      level: "collapsed",
      header: "/compact now",
      body: [],
      nextLevelShowsMore: false,
    },
    expanded: { level: "expanded", header: "/compact now", body: [] },
  };
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      userTurnPartView.render(
        { kind: "slashCommand", command: "/compact", args: "now" },
        level,
        CONTEXT,
      ),
      commandRenderings[level],
    );
  }
  assert.equal(
    renderingHeader(
      userTurnPartView.render(
        { kind: "bashInput", command: "ls" },
        "expanded",
        CONTEXT,
      ),
    ),
    "! ls",
  );
  const output = { kind: "commandOutput", text: "a\nb" } as const;
  assert.deepEqual(userTurnPartView.render(output, "collapsed", CONTEXT), {
    level: "collapsed",
    header: undefined,
    body: [{ text: "2 lines", kind: "result" }],
    nextLevelShowsMore: true,
  });
  assert.deepEqual(
    renderingBody(userTurnPartView.render(output, "expanded", CONTEXT)),
    [{ text: "a\nb", kind: "result" }],
  );
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashOutput", stdout: "", stderr: " " },
      "expanded",
      CONTEXT,
    ),
    { level: "expanded", header: undefined, body: [] },
  );
});
