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

test("a header link wraps the arg in OSC 8: a file by its file URL, a web page by its URL", () => {
  const linked = (header: ToolHeader): string =>
    callLines(
      header,
      "collapsed",
      { ...context("Tool", 200), hyperlinks: true },
      false,
    ).lines[0] ?? "";
  const osc8 = (text: string, href: string): string =>
    `Tool(\u001b]8;;${href}\u001b\\${text}\u001b]8;;\u001b\\)`;
  assert.equal(
    linked({ arg: "a b.ts", link: { kind: "file", path: "/repo/a b.ts" } }),
    osc8("a b.ts", "file:///repo/a%20b.ts"),
  );
  assert.equal(
    linked({ arg: "x", link: { kind: "web", url: "http://example.com/a b" } }),
    osc8("x", "http://example.com/a%20b"),
  );
});

test("a header link survives wrapping and cutting: one span per line's share of the arg", () => {
  const header: ToolHeader = {
    arg: "one two three four five six seven eight nine",
    link: { kind: "web", url: "https://example.com/" },
  };
  const linkedLines = (
    level: Exclude<ShownLevel, "coalesced">,
    width: number,
  ): readonly string[] =>
    callLines(
      header,
      level,
      { ...context("Bash", width), hyperlinks: true },
      false,
    ).lines;
  const link = (text: string): string =>
    `\u001b]8;;https://example.com/\u001b\\${text}\u001b]8;;\u001b\\`;
  // Plain, these are "Bash(one two three" / "    four five six…)".
  assert.deepEqual(linkedLines("collapsed", 20), [
    `Bash(${link("one two three")}`,
    `    ${link("four five six…")})`,
  ]);
  assert.deepEqual(linkedLines("expanded", 20), [
    `Bash(${link("one two three")}`,
    `    ${link("four five six")}`,
    `    ${link("seven eight")}`,
    `    ${link("nine")})`,
  ]);
  assert.deepEqual(linkedLines("one-line", 20), [
    `Bash(${link("one two three…")})`,
  ]);
  // Under a description, the arg line is linked and the description not.
  assert.deepEqual(
    callLines(
      { ...header, description: "Count" },
      "collapsed",
      { ...context("Bash", 20), hyperlinks: true },
      false,
    ).lines,
    ["Bash(Count)", `    ${link("one two three f…")}`],
  );
  assert.deepEqual(
    callLines(
      { ...header, description: "Count" },
      "one-line",
      { ...context("Bash", 20), hyperlinks: true },
      false,
    ).lines,
    ["Bash(Count)"],
  );
});

test("an untrusted link target stays plain text", () => {
  const plain = (link: ToolHeader["link"]): string =>
    callLines(
      { arg: "x", link },
      "collapsed",
      { ...context("Tool", 200), hyperlinks: true },
      false,
    ).lines[0] ?? "";
  for (const link of [
    { kind: "file", path: "notes.txt" },
    { kind: "file", path: "/repo/evil\u001b.ts" },
    { kind: "web", url: "javascript:alert(1)" },
    { kind: "web", url: "file:///etc/passwd" },
    { kind: "web", url: "not a url" },
    { kind: "web", url: "https://exa\nmple.com" },
    { kind: "web", url: "https://example.com/\u009b31m" },
  ] as const) {
    assert.equal(plain(link), "Tool(x)", JSON.stringify(link));
  }
});
