import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  KeybindingsManager,
  resetCapabilitiesCache,
  setCapabilities,
  setKeybindings,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { stripAnsi } from "../../core/generated/text.ts";
import { CLAUCTL_KEYBINDINGS } from "../keybindings.ts";
import {
  ERROR_RESULT_BLOCK_STYLE,
  RESULT_BLOCK_STYLE,
  resultBlockLines,
  ToolExecutionComponent,
  wrapHeaderArg,
} from "./tool-execution.ts";

// The TUI hints read clauctl's keybindings (runInteractive installs them).
setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));

function withHyperlinks<T>(hyperlinks: boolean, body: () => T): T {
  setCapabilities({ images: null, trueColor: false, hyperlinks });
  try {
    return body();
  } finally {
    resetCapabilitiesCache();
  }
}

function headerLine(component: ToolExecutionComponent, width: number): string {
  const lines = component.render(width);
  // render() emits a leading blank line before the header.
  return lines[1]!;
}

/** Rendered lines after the leading blank line, ANSI-stripped. */
function plainLines(
  component: ToolExecutionComponent,
  width: number,
): string[] {
  return component
    .render(width)
    .slice(1)
    .map((line) => stripAnsi(line).trimEnd());
}

test("Bash header: description on the header line, command beneath it", () => {
  const component = new ToolExecutionComponent(
    {
      name: "Bash",
      input: { description: "List files", command: "ls\n-la /tmp" },
    },
    undefined,
  );
  assert.deepEqual(plainLines(component, 80), [
    "▸ Bash(List files)",
    "      ls -la /tmp (ctrl+o to expand)",
  ]);
  // The command line truncates to the width rather than wrapping.
  assert.deepEqual(plainLines(component, 12), [
    "▸ Bash(List",
    "      files)",
    "      ls -l…",
  ]);
});

test("Bash header without a description is the command, wrapped as before", () => {
  const component = new ToolExecutionComponent(
    { name: "Bash", input: { command: "ls -la" } },
    undefined,
  );
  assert.deepEqual(plainLines(component, 80), ["▸ Bash(ls -la)"]);
  assert.deepEqual(
    plainLines(
      new ToolExecutionComponent({ name: "Bash", input: "nope" }, undefined),
      80,
    ),
    ["▸ Bash"],
  );
});

test("AskUserQuestion renders nothing until it resolves, then its outcome header", () => {
  const component = new ToolExecutionComponent(
    {
      name: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Cats or dogs?",
            header: "Pet",
            multiSelect: false,
            options: [
              { label: "Cats", description: "" },
              { label: "Dogs", description: "" },
            ],
          },
        ],
      },
    },
    undefined,
  );
  assert.deepEqual(component.render(80), []);
  component.updateResult({
    toolUseId: "t",
    content: "declined",
    isError: true,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ AskUserQuestion, user declined",
    // Options without descriptions or previews: expanded adds nothing.
    "  ✗  · Cats or dogs? (Cats / Dogs)",
  ]);
});

test("a header cut to the width earns the expand hint", () => {
  const component = new ToolExecutionComponent(
    { name: "Bash", input: { description: "Long", command: "x".repeat(100) } },
    undefined,
  );
  const lines = plainLines(component, 60);
  assert.equal(lines.length, 2);
  assert.match(lines[1] ?? "", /^ {6}x+… \(ctrl\+o to expand\)$/u);
});

test("an expanded header wraps in full instead of cutting", () => {
  const path = `/${"segment".repeat(30)}.ts`;
  const plain = new ToolExecutionComponent(
    { name: "Read", input: { file_path: path } },
    undefined,
  );
  assert.equal(plainLines(plain, 60).length, 2);
  plain.setExpansionLevel("expanded");
  const plainExpanded = plainLines(plain, 60);
  assert.ok(plainExpanded.length > 2);
  assert.equal(
    plainExpanded.map((line) => line.trimStart()).join(""),
    `▸ Read(${path})`,
  );
});

test("collapsed result: one source line shown, more counted, errors with ✗", () => {
  const component = new ToolExecutionComponent(
    { name: "Grep", input: {} },
    undefined,
  );
  component.updateResult({
    toolUseId: "t",
    content: "src/a.ts\n",
    isError: false,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), ["▸ Grep", "  ⤷  src/a.ts"]);
  component.updateResult({
    toolUseId: "t",
    content: "a\nb\nc",
    isError: false,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ⤷  3 lines (ctrl+o to expand)",
  ]);
  component.updateResult({
    toolUseId: "t",
    content: "grep: src: No such file",
    isError: true,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ✗  grep: src: No such file",
  ]);
  component.updateResult({
    toolUseId: "t",
    content: "grep: bad pattern\nusage: grep …",
    isError: true,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ✗  grep: bad pattern (ctrl+o to expand)",
  ]);
  // Expanded: the full result under ⤷ regardless; empty args show nothing.
  component.setExpansionLevel("expanded");
  assert.deepEqual(plainLines(component, 80).slice(1), [
    "  ⤷  grep: bad pattern",
    "     usage: grep …",
  ]);
});

test("only a collapsed error result is error-styled", () => {
  const component = new ToolExecutionComponent(
    { name: "Grep", input: {} },
    undefined,
  );
  component.updateResult({
    toolUseId: "t",
    content: "boom",
    isError: true,
    toolUseResult: undefined,
  });
  const collapsed = resultBlockLines(
    "boom",
    80,
    ERROR_RESULT_BLOCK_STYLE,
    "truncate",
  ).lines;
  assert.deepEqual(component.render(80).slice(-collapsed.length), collapsed);
  component.setExpansionLevel("expanded");
  const expanded = resultBlockLines("boom", 80, RESULT_BLOCK_STYLE).lines;
  assert.deepEqual(component.render(80).slice(-expanded.length), expanded);
});

test("the expand hint follows the current app.tools.expand binding", () => {
  const component = new ToolExecutionComponent(
    { name: "Grep", input: {} },
    undefined,
  );
  component.updateResult({
    toolUseId: "t",
    content: "a\nb",
    isError: false,
    toolUseResult: undefined,
  });
  try {
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, {
        "app.tools.expand": "ctrl+e",
      }),
    );
    assert.equal(
      plainLines(component, 80)[1],
      "  ⤷  2 lines (ctrl+e to expand)",
    );
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, { "app.tools.expand": [] }),
    );
    assert.equal(plainLines(component, 80)[1], "  ⤷  2 lines");
  } finally {
    setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));
  }
});

test("header path is an OSC 8 file link when hyperlinks are supported", () => {
  const component = new ToolExecutionComponent(
    { name: "Read", input: { file_path: "/repo/src/a.ts" } },
    "/repo",
  );
  const line = withHyperlinks(true, () => headerLine(component, 80));
  const url = pathToFileURL("/repo/src/a.ts").href;
  assert.ok(
    line.includes(`\u001b]8;;${url}\u001b\\src/a.ts\u001b]8;;\u001b\\`),
  );
});

test("header path stays plain without hyperlink capability", () => {
  const component = new ToolExecutionComponent(
    { name: "Read", input: { file_path: "/repo/src/a.ts" } },
    "/repo",
  );
  const line = withHyperlinks(false, () => headerLine(component, 80));
  assert.ok(line.includes("src/a.ts)"));
  assert.ok(!line.includes("\u001b]8;"));
});

test("header path stays plain when the arg wraps or truncates", () => {
  const longPath = `/repo/${"deeply/".repeat(20)}file.ts`;
  const component = new ToolExecutionComponent(
    { name: "Read", input: { file_path: longPath } },
    "/repo",
  );
  const lines = withHyperlinks(true, () => component.render(40));
  assert.ok(!lines.join("\n").includes("\u001b]8;"));
});

test("header path stays plain for control-byte or relative paths", () => {
  const escPath = "/repo/evil\u001b]8;;x\u001b\\.ts";
  const escComponent = new ToolExecutionComponent(
    { name: "Read", input: { file_path: escPath } },
    undefined,
  );
  const escLines = withHyperlinks(true, () => escComponent.render(200));
  assert.ok(!escLines.join("\n").includes("\u001b]8;;file:"));

  const c1Component = new ToolExecutionComponent(
    { name: "Read", input: { file_path: "/repo/evil\u009b31mred.ts" } },
    undefined,
  );
  const c1Lines = withHyperlinks(true, () => c1Component.render(200));
  assert.ok(!c1Lines.join("\n").includes("\u001b]8;;file:"));

  const relComponent = new ToolExecutionComponent(
    { name: "Read", input: { file_path: "notes.txt" } },
    "/repo",
  );
  const relLines = withHyperlinks(true, () => relComponent.render(80));
  assert.ok(!relLines.join("\n").includes("\u001b]8;"));
});

test("wrapHeaderArg: word wrap, embedded newlines, truncation flag", () => {
  assert.deepEqual(wrapHeaderArg("ls -la)", 80, 74, 2), {
    lines: ["ls -la)"],
    truncated: false,
  });
  // Wraps at whitespace onto the continuation capacity.
  assert.deepEqual(wrapHeaderArg("echo one two)", 8, 74, 2), {
    lines: ["echo one", "two)"],
    truncated: false,
  });
  // Embedded newlines break lines; content beyond maxLines reports truncated.
  assert.deepEqual(wrapHeaderArg("a\nb\nc)", 80, 74, 2), {
    lines: ["a", "b"],
    truncated: true,
  });
  // A word longer than the line hard-breaks.
  assert.deepEqual(wrapHeaderArg("abcdefgh)", 4, 4, 3), {
    lines: ["abcd", "efgh", ")"],
    truncated: false,
  });
});

test("wrapHeaderArg: measures display columns, breaks only between graphemes", () => {
  // Wide chars take two columns each. "日本語です": Japanese, "it is
  // Japanese".
  assert.deepEqual(wrapHeaderArg("日本語です", 4, 4, 5), {
    lines: ["日本", "語で", "す"],
    truncated: false,
  });
  // A grapheme wider than the line still advances, whole. "👍🏽": thumbs-up
  // emoji plus a skin-tone modifier, two code points in one grapheme.
  assert.deepEqual(wrapHeaderArg("👍🏽x", 1, 1, 5), {
    lines: ["👍🏽", "x"],
    truncated: false,
  });
});

test("an expanded wide-char header fits the width on every line", () => {
  // "日本語": Japanese for "Japanese language".
  const path = `/${"日本語".repeat(20)}.ts`;
  const component = new ToolExecutionComponent(
    { name: "Read", input: { file_path: path } },
    undefined,
  );
  for (const expanded of [false, true]) {
    component.setExpansionLevel(expanded ? "expanded" : "collapsed");
    const lines = plainLines(component, 30);
    assert.ok(lines.every((line) => visibleWidth(line) <= 30));
    if (expanded) {
      assert.equal(
        lines.map((line) => line.trimStart()).join(""),
        `▸ Read(${path})`,
      );
    }
  }
});

test("resultBlockLines: a wrapped line's continuations keep its leading whitespace", () => {
  const style = {
    glyph: "⤷",
    glyphColor: (text: string) => text,
    textColor: (text: string) => text,
  };
  // Width 21 leaves 16 columns after the 5-column result indent.
  const lines = resultBlockLines(
    "· Q\n → A\n   one two three four",
    21,
    style,
  ).lines.map((line) => line.trimEnd());
  assert.deepEqual(lines, [
    "  ⤷  · Q",
    "      → A",
    "        one two three",
    "        four",
  ]);
});
