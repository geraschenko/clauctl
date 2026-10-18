import assert from "node:assert/strict";
import { test } from "node:test";
import { userTurnPartView } from "./user-turn-part-view.ts";

const CONTEXT = { maxChars: 80 };

test("userTurnPartView: commands are one line at every level, output collapses", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      userTurnPartView.render(
        { kind: "slashCommand", command: "/compact", args: "now" },
        level,
        CONTEXT,
      ),
      { header: "/compact now", body: [], nextLevelShowsMore: false },
    );
  }
  assert.equal(
    userTurnPartView.render(
      { kind: "bashInput", command: "ls" },
      "expanded",
      CONTEXT,
    ).header,
    "! ls",
  );
  const output = { kind: "commandOutput", text: "a\nb" } as const;
  assert.deepEqual(userTurnPartView.render(output, "collapsed", CONTEXT), {
    header: undefined,
    body: [{ text: "2 lines", kind: "result" }],
    nextLevelShowsMore: true,
  });
  assert.deepEqual(userTurnPartView.render(output, "expanded", CONTEXT).body, [
    { text: "a\nb", kind: "result" },
  ]);
  assert.deepEqual(
    userTurnPartView.render(
      { kind: "bashOutput", stdout: "", stderr: " " },
      "expanded",
      CONTEXT,
    ),
    { header: undefined, body: [], nextLevelShowsMore: false },
  );
});
