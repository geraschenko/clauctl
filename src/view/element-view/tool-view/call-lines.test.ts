import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_STYLE } from "../../style/index.ts";
import type { ShownLevel } from "../expansion-level.ts";
import { callLines } from "./call-lines.ts";
import type { ToolHeader, ToolViewContext } from "./tool-view.ts";

function context(toolName: string, width: number): ToolViewContext {
  return {
    style: PLAIN_STYLE,
    width,
    markdownTheme: undefined,
    hyperlinks: false,
    cwd: undefined,
    toolName,
  };
}

function lines(
  header: ToolHeader,
  level: Exclude<ShownLevel, "coalesced">,
  toolName: string,
  width: number,
  isError = false,
): readonly string[] {
  return callLines(header, level, context(toolName, width), isError).lines;
}

test("one-line cuts the text before the whole line, keeping the outcome", () => {
  const bash = { arg: "ls -la /some/long/path" };
  assert.deepEqual(lines(bash, "one-line", "Bash", 80), [
    "Bash(ls -la /some/long/path)",
  ]);
  assert.deepEqual(lines(bash, "one-line", "Bash", 16), ["Bash(ls -la /s…)"]);
  const edit = { arg: "src/long/file.ts", outcome: "+3 -1" };
  assert.deepEqual(lines(edit, "one-line", "Edit", 80), [
    "Edit(src/long/file.ts) → +3 -1",
  ]);
  assert.deepEqual(lines(edit, "one-line", "Edit", 16), ["Edit(s…) → +3 -1"]);
  // No room for the text: the whole line is cut.
  assert.deepEqual(lines(edit, "one-line", "Edit", 10), ["Edit(src/…"]);
});

test("one-line: an error result without an outcome reads `→ error`", () => {
  assert.deepEqual(lines({ arg: "x" }, "one-line", "Read", 80, true), [
    "Read(x) → error",
  ]);
  assert.deepEqual(
    lines({ arg: "x", outcome: "denied" }, "one-line", "Read", 80, true),
    ["Read(x) → denied"],
  );
});

test("a name-only call is cut to the width", () => {
  assert.deepEqual(lines({}, "one-line", "VeryLongToolName", 80), [
    "VeryLongToolName",
  ]);
  assert.deepEqual(lines({}, "one-line", "VeryLongToolName", 8), ["VeryLon…"]);
  assert.deepEqual(lines({}, "collapsed", "VeryLongToolName", 8), ["VeryLon…"]);
});

test("collapsed wraps to two lines and ends a cut with `…)`; expanded shows it all", () => {
  const header = { arg: "one two three four five six seven eight nine" };
  assert.deepEqual(lines(header, "collapsed", "Bash", 20), [
    "Bash(one two three",
    "    four five six…)",
  ]);
  assert.deepEqual(lines(header, "expanded", "Bash", 20), [
    "Bash(one two three",
    "    four five six",
    "    seven eight",
    "    nine)",
  ]);
});

test("a description takes the parentheses; above one-line the arg follows on its own line", () => {
  const header = { description: "List files", arg: "ls -la" };
  assert.deepEqual(lines(header, "one-line", "Bash", 80), ["Bash(List files)"]);
  assert.deepEqual(lines(header, "collapsed", "Bash", 80), [
    "Bash(List files)",
    "    ls -la",
  ]);
});
