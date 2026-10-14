import assert from "node:assert/strict";
import { test } from "node:test";
import { userTurnRendering } from "./user-turn-view.ts";

const CONTEXT = { maxChars: 80 };

test("userTurnRendering: commands are one line at every level, output collapses", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      userTurnRendering(
        { kind: "slashCommand", command: "/compact", args: "now" },
        level,
        CONTEXT,
      ),
      { header: "/compact now", body: [], nextLevelShowsMore: false },
    );
  }
  assert.equal(
    userTurnRendering({ kind: "bashInput", command: "ls" }, "expanded", CONTEXT)
      .header,
    "! ls",
  );
  const output = { kind: "commandOutput", text: "a\nb" } as const;
  assert.deepEqual(userTurnRendering(output, "collapsed", CONTEXT), {
    header: undefined,
    body: [{ text: "2 lines", kind: "result" }],
    nextLevelShowsMore: true,
  });
  assert.deepEqual(userTurnRendering(output, "expanded", CONTEXT).body, [
    { text: "a\nb", kind: "result" },
  ]);
  assert.deepEqual(
    userTurnRendering(
      { kind: "bashOutput", stdout: "", stderr: " " },
      "expanded",
      CONTEXT,
    ),
    { header: undefined, body: [], nextLevelShowsMore: false },
  );
});
