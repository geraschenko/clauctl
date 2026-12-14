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
  ANSI_STYLE,
  TOOL_RESULT_ERROR_GLYPH,
  TOOL_RESULT_GLYPH,
} from "../../view/style/index.ts";
import { toolElementWithoutApiMessage } from "../../view/element/index.ts";
import { ToolExecutionComponent } from "./tool-execution.ts";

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

/** The lines of a call shown at collapsed or above: its spaced block's
 *  content. */
function blockLines(
  component: ToolExecutionComponent,
  width: number,
): string[] {
  const lines = component.render(width);
  assert.equal(lines[0], "");
  assert.equal(lines.at(-1), "");
  return lines.slice(1, -1);
}

function headerLine(component: ToolExecutionComponent, width: number): string {
  return blockLines(component, width)[0]!;
}

/** Block lines, ANSI-stripped. */
function plainLines(
  component: ToolExecutionComponent,
  width: number,
): string[] {
  return blockLines(component, width).map((line) => stripAnsi(line).trimEnd());
}

test("Bash header: description on the header line, command beneath it", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      {
        name: "Bash",
        input: { description: "List files", command: "ls\n-la /tmp" },
      },
      undefined,
    ),
    () => "collapsed",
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
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Bash", input: { command: "ls -la" } },
      undefined,
    ),
    () => "collapsed",
  );
  assert.deepEqual(plainLines(component, 80), ["▸ Bash(ls -la)"]);
  assert.deepEqual(
    plainLines(
      new ToolExecutionComponent(
        toolElementWithoutApiMessage(
          "toolu_t",
          { name: "Bash", input: "nope" },
          undefined,
        ),
        () => "collapsed",
      ),
      80,
    ),
    ["▸ Bash"],
  );
});

test("AskUserQuestion renders nothing until it resolves, then its outcome header", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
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
    ),
    () => "collapsed",
  );
  assert.deepEqual(component.render(80), []);
  component.updateResult({
    toolUseId: "toolu_t",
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
    toolElementWithoutApiMessage(
      "toolu_t",
      {
        name: "Bash",
        input: { description: "Long", command: "x".repeat(100) },
      },
      undefined,
    ),
    () => "collapsed",
  );
  const lines = plainLines(component, 60);
  assert.equal(lines.length, 2);
  assert.match(lines[1] ?? "", /^ {6}x+… \(ctrl\+o to expand\)$/u);
});

test("an expanded header wraps in full instead of cutting", () => {
  const path = `/${"segment".repeat(30)}.ts`;
  const plain = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: path } },
      undefined,
    ),
    () => "collapsed",
  );
  assert.equal(plainLines(plain, 60).length, 2);
  plain.setLevelOf(() => "expanded");
  const plainExpanded = plainLines(plain, 60);
  assert.ok(plainExpanded.length > 2);
  assert.equal(
    plainExpanded.map((line) => line.trimStart()).join(""),
    `▸ Read(${path})`,
  );
});

test("collapsed result: one source line shown, more counted, errors with ✗", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Grep", input: {} },
      undefined,
    ),
    () => "collapsed",
  );
  component.updateResult({
    toolUseId: "toolu_t",
    content: "src/a.ts\n",
    isError: false,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), ["▸ Grep", "  ⤷  src/a.ts"]);
  component.updateResult({
    toolUseId: "toolu_t",
    content: "a\nb\nc",
    isError: false,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ⤷  3 lines (ctrl+o to expand)",
  ]);
  component.updateResult({
    toolUseId: "toolu_t",
    content: "grep: src: No such file",
    isError: true,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ✗  grep: src: No such file",
  ]);
  component.updateResult({
    toolUseId: "toolu_t",
    content: "grep: bad pattern\nusage: grep …",
    isError: true,
    toolUseResult: undefined,
  });
  assert.deepEqual(plainLines(component, 80), [
    "▸ Grep",
    "  ✗  grep: bad pattern (ctrl+o to expand)",
  ]);
  // Expanded: the full result under ⤷ regardless; empty args show nothing.
  component.setLevelOf(() => "expanded");
  assert.deepEqual(plainLines(component, 80).slice(1), [
    "  ⤷  grep: bad pattern",
    "     usage: grep …",
  ]);
});

test("only a collapsed error result is error-styled", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Grep", input: {} },
      undefined,
    ),
    () => "collapsed",
  );
  component.updateResult({
    toolUseId: "toolu_t",
    content: "boom",
    isError: true,
    toolUseResult: undefined,
  });
  assert.equal(
    blockLines(component, 80).at(-1),
    `  ${ANSI_STYLE.error(`${TOOL_RESULT_ERROR_GLYPH}  `)}${ANSI_STYLE.error("boom")}`,
  );
  component.setLevelOf(() => "expanded");
  assert.equal(
    blockLines(component, 80).at(-1),
    `  ${ANSI_STYLE.grey(`${TOOL_RESULT_GLYPH}  `)}boom`,
  );
});

test("the expand hint follows the current app.tools.expand binding", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Grep", input: {} },
      undefined,
    ),
    () => "collapsed",
  );
  component.updateResult({
    toolUseId: "toolu_t",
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
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: "/repo/src/a.ts" } },
      "/repo",
    ),
    () => "collapsed",
  );
  const line = withHyperlinks(true, () => headerLine(component, 80));
  const url = pathToFileURL("/repo/src/a.ts").href;
  assert.ok(
    line.includes(`\u001b]8;;${url}\u001b\\src/a.ts\u001b]8;;\u001b\\`),
  );
});

test("header path stays plain without hyperlink capability", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: "/repo/src/a.ts" } },
      "/repo",
    ),
    () => "collapsed",
  );
  const line = withHyperlinks(false, () => headerLine(component, 80));
  assert.ok(line.includes("src/a.ts)"));
  assert.ok(!line.includes("\u001b]8;"));
});

test("a wrapped and cut header path links on every line, within the width", () => {
  const longPath = `/repo/${"deeply/".repeat(20)}file.ts`;
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: longPath } },
      "/repo",
    ),
    () => "collapsed",
  );
  const [first, second] = withHyperlinks(true, () =>
    blockLines(component, 40),
  ) as [string, string];
  const open = `\u001b]8;;${pathToFileURL(longPath).href}\u001b\\`;
  // The expand hint's cut of the second line (pi-tui's truncateToWidth)
  // closes the span it cuts into.
  const close = "\u001b]8;;\u001b\\";
  for (const line of [first, second]) {
    assert.ok(line.includes(open), JSON.stringify(line));
    assert.ok(line.indexOf(close) > line.indexOf(open), JSON.stringify(line));
    assert.ok(visibleWidth(line) <= 40, JSON.stringify(line));
  }
});

test("header path stays plain for control-byte or relative paths", () => {
  const escPath = "/repo/evil\u001b]8;;x\u001b\\.ts";
  const escComponent = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: escPath } },
      undefined,
    ),
    () => "collapsed",
  );
  const escLines = withHyperlinks(true, () => escComponent.render(200));
  assert.ok(!escLines.join("\n").includes("\u001b]8;;file:"));

  const c1Component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: "/repo/evil\u009b31mred.ts" } },
      undefined,
    ),
    () => "collapsed",
  );
  const c1Lines = withHyperlinks(true, () => c1Component.render(200));
  assert.ok(!c1Lines.join("\n").includes("\u001b]8;;file:"));

  const relComponent = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: "notes.txt" } },
      "/repo",
    ),
    () => "collapsed",
  );
  const relLines = withHyperlinks(true, () => relComponent.render(80));
  assert.ok(!relLines.join("\n").includes("\u001b]8;"));
});

test("an expanded wide-char header fits the width on every line", () => {
  // "日本語": Japanese for "Japanese language".
  const path = `/${"日本語".repeat(20)}.ts`;
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Read", input: { file_path: path } },
      undefined,
    ),
    () => "collapsed",
  );
  for (const expanded of [false, true]) {
    component.setLevelOf(() => (expanded ? "expanded" : "collapsed"));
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

test("a call is a spaced block at collapsed and above, its lines alone at one-line", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Bash", input: { command: "ls" } },
      undefined,
    ),
    () => "one-line",
  );
  assert.deepEqual(
    component.render(80).map((line) => stripAnsi(line)),
    ["▸ Bash(ls)"],
  );
  component.setLevelOf(() => "collapsed");
  assert.deepEqual(
    component.render(80).map((line) => stripAnsi(line)),
    ["", "▸ Bash(ls)", ""],
  );
});

test("Read, Write, Edit and WebFetch link their header arg at every lines level", () => {
  const fileUrl = pathToFileURL("/repo/src/a.ts").href;
  const calls = [
    { name: "Read", input: { file_path: "/repo/src/a.ts" }, href: fileUrl },
    {
      name: "Write",
      input: { file_path: "/repo/src/a.ts", content: "x" },
      href: fileUrl,
    },
    {
      name: "Edit",
      input: { file_path: "/repo/src/a.ts", old_string: "a", new_string: "b" },
      href: fileUrl,
    },
    {
      name: "WebFetch",
      input: { url: "https://example.com/page", prompt: "p" },
      href: "https://example.com/page",
    },
  ];
  for (const { name, input, href } of calls) {
    for (const level of ["one-line", "collapsed", "expanded"] as const) {
      const component = new ToolExecutionComponent(
        toolElementWithoutApiMessage("toolu_t", { name, input }, "/repo"),
        () => level,
      );
      const lines = withHyperlinks(true, () => component.render(80));
      assert.ok(
        lines.some((line) => line.includes(`\u001b]8;;${href}\u001b\\`)),
        `${name} at ${level}: ${JSON.stringify(lines)}`,
      );
    }
  }
});

test("a one-line Write with its result: a short outcome, its path linked even where the line is cut", () => {
  const path = `/repo/${"deeply/".repeat(8)}file.md`;
  const href = pathToFileURL(path).href;
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "toolu_t",
      { name: "Write", input: { file_path: path, content: "a\nb\n" } },
      "/repo",
    ),
    () => "one-line",
  );
  component.updateResult({
    toolUseId: "toolu_t",
    content: `File created successfully at: ${path}`,
    isError: false,
    toolUseResult: { type: "create", filePath: path, content: "a\nb\n" },
  });
  for (const width of [200, 60, 30]) {
    const [line] = withHyperlinks(true, () => component.render(width));
    assert.ok(line?.includes(`\u001b]8;;${href}\u001b\\`), `width ${width}`);
    assert.ok(visibleWidth(line) <= width, `width ${width}`);
  }
  assert.equal(
    stripAnsi(withHyperlinks(false, () => component.render(200))[0]!),
    `▸ Write(${"deeply/".repeat(8)}file.md) → 2 lines`,
  );
});
