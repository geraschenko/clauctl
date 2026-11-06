import assert from "node:assert/strict";
import { test } from "node:test";
import { homedir } from "node:os";
import { stripAnsi } from "../../../core/generated/text.ts";
import { ANSI_STYLE, PLAIN_STYLE } from "../../style/index.ts";
import { abbreviatePath } from "./args.ts";
import { collapsedOutputSummary, resultOutcome } from "./shared-renderings.ts";
import type {
  ResultParagraph,
  ToolView,
  ToolViewContext,
} from "./tool-view.ts";
import { toolViewFor } from "./tool-view-for.ts";
import type { CoalescedClause } from "../element-rendering.ts";
import type { ShownLevel } from "../expansion-level.ts";
import type { ToolResult } from "../../element/index.ts";

/** A plain context wide enough that nothing is cut. */
function context(
  toolName: string,
  overrides: Partial<ToolViewContext> = {},
): ToolViewContext {
  return {
    style: PLAIN_STYLE,
    width: 200,
    markdownTheme: undefined,
    hyperlinks: false,
    cwd: undefined,
    toolName,
    ...overrides,
  };
}

const PLAIN = context("Tool");

// Tests exercise views through toolViewFor — the erased ToolView<unknown>
// shape callers use — so fixture args need no generated-type ceremony.
const agentView = toolViewFor("Agent");
const askUserQuestionView = toolViewFor("AskUserQuestion");
const bashView = toolViewFor("Bash");
const defaultToolView = toolViewFor("Grep");
const editView = toolViewFor("Edit");
const readView = toolViewFor("Read");
const webSearchView = toolViewFor("WebSearch");
const writeView = toolViewFor("Write");

/** The call's lines at a level above coalesced. */
function renderedCallLines(
  view: ToolView<unknown>,
  args: unknown,
  level: Exclude<ShownLevel, "coalesced">,
  toolContext: ToolViewContext,
  toolResult?: ToolResult,
): readonly string[] {
  const { rendering } = view.render(args, level, toolContext, toolResult);
  assert.ok(rendering.level !== "coalesced", rendering.level);
  return rendering.lines;
}

/** Whether the next level shows more than the call at `level`. */
function nextLevelShowsMore(
  view: ToolView<unknown>,
  args: unknown,
  level: "one-line" | "collapsed",
  toolContext: ToolViewContext,
  toolResult?: ToolResult,
): boolean {
  const call = view.render(args, level, toolContext, toolResult);
  if (level === "one-line" || toolResult === undefined) {
    return call.nextLevelShowsMore;
  }
  return (
    call.nextLevelShowsMore ||
    view.renderResult(args, toolResult, level, toolContext).nextLevelShowsMore
  );
}

/** A coalesced rendering's clause. */
function coalescedClause(
  view: ToolView<unknown>,
  args: unknown,
  toolContext: ToolViewContext,
  toolResult?: ToolResult,
): CoalescedClause {
  const { rendering } = view.render(args, "coalesced", toolContext, toolResult);
  assert.ok(rendering.level === "coalesced", rendering.level);
  return rendering.coalescedClause;
}

function paragraphs(
  view: ToolView<unknown>,
  args: unknown,
  toolResult: ToolResult,
  level: "collapsed" | "expanded",
  toolContext: ToolViewContext,
): readonly ResultParagraph[] {
  return view.renderResult(args, toolResult, level, toolContext).paragraphs;
}

/** The collapsed result's first paragraph: the view's collapsed summary. */
function collapsedSummary(
  view: ToolView<unknown>,
  args: unknown,
  toolResult: ToolResult,
  toolContext: ToolViewContext,
): string {
  return (
    paragraphs(view, args, toolResult, "collapsed", toolContext)[0]?.lines.join(
      "\n",
    ) ?? ""
  );
}

/** The expanded result's hanging paragraph (Edit's diff, Write's
 *  preview). */
function hangingBlock(
  view: ToolView<unknown>,
  args: unknown,
  toolResult: ToolResult,
  toolContext: ToolViewContext,
): string | undefined {
  return paragraphs(view, args, toolResult, "expanded", toolContext)
    .find((paragraph) => paragraph.part === "resultHang")
    ?.lines.join("\n");
}

function result(
  toolUseResult: unknown,
  isError = false,
  content = "",
): ToolResult {
  return { toolUseId: "t", content, isError, toolUseResult };
}

test("abbreviatePath: cwd-relative, ~-abbreviated, absolute", () => {
  assert.equal(abbreviatePath("/repo/src/a.ts", "/repo"), "src/a.ts");
  assert.equal(
    abbreviatePath(`${homedir()}/notes.txt`, "/repo"),
    "~/notes.txt",
  );
  assert.equal(abbreviatePath("/etc/hosts", "/repo"), "/etc/hosts");
  assert.equal(abbreviatePath("/repo/src/a.ts", undefined), "/repo/src/a.ts");
  // Relative paths display normalized (write-preview capture).
  assert.equal(abbreviatePath("./lines.txt", "/repo"), "lines.txt");
  assert.equal(abbreviatePath("./lines.txt", undefined), "lines.txt");
});

test("toolViewFor: known tools resolve, unknown/legacy tools take the default", () => {
  const edited = result(
    { structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["+a"] }] },
    false,
    "out",
  );
  const summary = (name: string): string =>
    collapsedSummary(toolViewFor(name), {}, edited, context(name));
  assert.equal(summary("Edit"), "Added 1 line");
  for (const name of ["Grep", "mcp__foo__bar", "toString"]) {
    assert.equal(summary(name), "out", name);
  }
});

test("collapsedOutputSummary: one source line shown, more counted", () => {
  assert.equal(collapsedOutputSummary(""), "");
  assert.equal(collapsedOutputSummary("only line"), "only line");
  assert.equal(collapsedOutputSummary("a\nb"), "2 lines");
  assert.equal(
    collapsedSummary(
      defaultToolView,
      {},
      result(undefined, false, " x\n"),
      PLAIN,
    ),
    "x",
  );
  assert.deepEqual(renderedCallLines(defaultToolView, {}, "collapsed", PLAIN), [
    "Tool",
  ]);
});

test("editView summary: singular/plural, zero parts omitted", () => {
  const summary = (lines: string[]): string | undefined =>
    collapsedSummary(
      editView,
      {},
      result({ structuredPatch: [{ oldStart: 1, newStart: 1, lines }] }),
      PLAIN,
    );
  assert.equal(summary(["+a"]), "Added 1 line");
  assert.equal(summary(["+a", "+b", "-c"]), "Added 2 lines, removed 1 line");
  assert.equal(summary(["-a"]), "Removed 1 line");
  assert.equal(summary([" context only"]), "");
  // Unexpected shapes fall back to the generic summary, not a crash.
  assert.equal(collapsedSummary(editView, {}, result(null), PLAIN), "");
  assert.equal(
    collapsedSummary(
      editView,
      {},
      result({ structuredPatch: "nope" }, false, "raw"),
      PLAIN,
    ),
    "raw",
  );
});

// Carved from the edit-scenario session (6bfdf5f9…): the mid-file div edit,
// whose rendering is pinned by scripts/tui-parity/out/edit.claude.txt.
const divHunk = {
  oldStart: 12,
  oldLines: 6,
  newStart: 12,
  newLines: 8,
  lines: [
    " ",
    " def div(a, b):",
    '     """Return the quotient of a and b."""',
    "+    if b == 0:",
    '+        raise ValueError("Division by zero is not allowed")',
    "     return a / b",
    " ",
    " def main():",
  ],
};

test("editView diff: claude layout with file-anchored numbers", () => {
  const body = hangingBlock(
    editView,
    {},
    result({ structuredPatch: [divHunk] }),
    PLAIN,
  );
  assert.equal(
    body!,
    [
      " 12",
      " 13  def div(a, b):",
      ' 14      """Return the quotient of a and b."""',
      " 15 +    if b == 0:",
      ' 16 +        raise ValueError("Division by zero is not allowed")',
      " 17      return a / b",
      " 18",
      " 19  def main():",
    ].join("\n"),
  );
});

test("editView diff: - runs group before + runs, old/new numbering", () => {
  const body = hangingBlock(
    editView,
    {},
    result({
      structuredPatch: [
        {
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 3,
          lines: [" ctx", "-old a", "+new a", "-old b", "+new b"],
        },
      ],
    }),
    PLAIN,
  );
  assert.equal(
    body!,
    [" 1  ctx", " 2 -old a", " 3 -old b", " 2 +new a", " 3 +new b"].join("\n"),
  );
});

test("editView diff: hunks separated by ..., width from widest number", () => {
  const body = hangingBlock(
    editView,
    {},
    result({
      structuredPatch: [
        {
          oldStart: 8,
          oldLines: 1,
          newStart: 8,
          newLines: 1,
          lines: ["-x", "+y"],
        },
        {
          oldStart: 120,
          oldLines: 1,
          newStart: 120,
          newLines: 1,
          lines: [" z"],
        },
      ],
    }),
    PLAIN,
  );
  assert.equal(body!, ["   8 -x", "   8 +y", "...", " 120  z"].join("\n"));
});

test("editView diff: no diff on error, malformed, or change-free patch", () => {
  assert.equal(hangingBlock(editView, {}, result(undefined), PLAIN), undefined);
  assert.equal(
    hangingBlock(
      editView,
      {},
      result({ structuredPatch: [divHunk] }, true),
      PLAIN,
    ),
    undefined,
  );
  assert.equal(
    hangingBlock(
      editView,
      {},
      result({ structuredPatch: [{ ...divHunk, oldStart: "12" }] }),
      PLAIN,
    ),
    undefined,
  );
  assert.equal(
    hangingBlock(
      editView,
      {},
      result({ structuredPatch: [{ ...divHunk, lines: [" ctx only"] }] }),
      PLAIN,
    ),
    undefined,
  );
});

test("readView: Read N lines from structured numLines; fold labels", () => {
  assert.equal(
    collapsedSummary(
      readView,
      {},
      result({ type: "text", file: { numLines: 42 } }),
      PLAIN,
    ),
    "Read 42 lines",
  );
  assert.equal(
    collapsedSummary(
      readView,
      {},
      result({ type: "text", file: { numLines: 1 } }),
      PLAIN,
    ),
    "Read 1 line",
  );
  assert.equal(collapsedSummary(readView, {}, result({}), PLAIN), "");
  const clause = coalescedClause(readView, {}, PLAIN, result({}));
  assert.deepEqual(clause.kind, { kind: "tool", name: "Tool" });
  assert.equal(clause.phrase(2, PLAIN_STYLE), "read 2 files");
  assert.equal(clause.phrase(1, PLAIN_STYLE), "read 1 file");
});

test("bashView: empty-output sentinel displays as (No output)", () => {
  assert.equal(
    collapsedSummary(
      bashView,
      {},
      result(undefined, false, "(Bash completed with no output)"),
      PLAIN,
    ),
    "(No output)",
  );
  // Real output and errors keep the generic collapse rule.
  assert.equal(
    collapsedSummary(bashView, {}, result(undefined, false, "hello"), PLAIN),
    "hello",
  );
  assert.equal(
    collapsedSummary(
      bashView,
      {},
      result(undefined, true, "(Bash completed with no output)"),
      PLAIN,
    ),
    "(Bash completed with no output)",
  );
});

test("bashView call: the description in the parentheses, the command beneath", () => {
  const bash = context("Bash");
  assert.deepEqual(
    renderedCallLines(
      bashView,
      { description: "List files", command: "ls -la" },
      "collapsed",
      bash,
    ),
    ["Bash(List files)", "    ls -la"],
  );
  assert.deepEqual(
    renderedCallLines(
      bashView,
      { description: "List files", command: "ls -la" },
      "one-line",
      bash,
    ),
    ["Bash(List files)"],
  );
  assert.deepEqual(
    renderedCallLines(bashView, { command: "ls" }, "collapsed", bash),
    ["Bash(ls)"],
  );
  assert.deepEqual(renderedCallLines(bashView, "nope", "collapsed", bash), [
    "Bash",
  ]);
});

test("readView call: abbreviated path with the offset/limit range", () => {
  const read = context("Read", { cwd: "/repo" });
  const call = (args: unknown): readonly string[] =>
    renderedCallLines(readView, args, "collapsed", read);
  assert.deepEqual(call({ file_path: "/repo/a.ts" }), ["Read(a.ts)"]);
  assert.deepEqual(call({ file_path: "/repo/a.ts", offset: 10, limit: 5 }), [
    "Read(a.ts:10-14)",
  ]);
  assert.deepEqual(call({ file_path: "/repo/a.ts", offset: 10 }), [
    "Read(a.ts:10-)",
  ]);
  assert.deepEqual(call({ file_path: "/repo/a.ts", limit: 5 }), [
    "Read(a.ts:1-5)",
  ]);
  assert.deepEqual(call({ file_path: "/repo/a.ts", pages: "1-3" }), [
    "Read(a.ts)",
  ]);
  assert.deepEqual(call({}), ["Read"]);
});

test("callArg: the collapsed call's argument, its path relative to the cwd", () => {
  assert.equal(
    readView.callArg({ file_path: "/repo/src/a.ts" }, "/repo"),
    "src/a.ts",
  );
  assert.equal(
    readView.callArg({ file_path: "/repo/src/a.ts" }, undefined),
    "/repo/src/a.ts",
  );
});

// Carved from the readonly-fold session (ae3aa47c…): the fruit.txt write,
// pinned by scripts/tui-parity/out/readonly-fold.claude.txt.
const fruitWrite = {
  type: "create",
  filePath: "/home/anton/fruit.txt",
  content: "apple\nbanana",
};

test("writeView: Wrote N lines summary with cwd-relative path", () => {
  assert.equal(
    collapsedSummary(
      writeView,
      {},
      result(fruitWrite),
      context("Write", {
        cwd: "/home/anton/.cache/clauctl-tui-parity/workdir/readonly-fold",
      }),
    ),
    "Wrote 2 lines to ../../../../fruit.txt",
  );
  assert.equal(
    collapsedSummary(
      writeView,
      {},
      result({ ...fruitWrite, content: "carrot" }),
      PLAIN,
    ),
    "Wrote 1 line to /home/anton/fruit.txt",
  );
  // Trailing newline adds no line; relative filePath stays as recorded.
  assert.equal(
    collapsedSummary(
      writeView,
      {},
      result({
        ...fruitWrite,
        filePath: "fruit.txt",
        content: "apple\nbanana\n",
      }),
      context("Write", { cwd: "/some/cwd" }),
    ),
    "Wrote 2 lines to fruit.txt",
  );
  assert.equal(
    collapsedSummary(
      writeView,
      {},
      result({ ...fruitWrite, filePath: "./fruit.txt" }),
      context("Write", { cwd: "/some/cwd" }),
    ),
    "Wrote 2 lines to fruit.txt",
  );
  // Unexpected shapes fall back to the bare ⤷ summary, not a crash.
  assert.equal(collapsedSummary(writeView, {}, result(undefined), PLAIN), "");
  assert.equal(
    collapsedSummary(writeView, {}, result(undefined, true), PLAIN),
    "Error writing file",
  );
});

test("writeView preview: line-numbered content preview", () => {
  assert.equal(
    hangingBlock(writeView, {}, result(fruitWrite), PLAIN),
    [" 1 apple", " 2 banana"].join("\n"),
  );
  // The preview is expanded only: collapsed is the outcome.
  assert.deepEqual(
    paragraphs(writeView, {}, result(fruitWrite), "collapsed", PLAIN),
    [{ part: "result", lines: ["Wrote 2 lines to /home/anton/fruit.txt"] }],
  );
  assert.equal(
    hangingBlock(writeView, {}, result(undefined), PLAIN),
    undefined,
  );
  assert.equal(
    hangingBlock(writeView, {}, result(fruitWrite, true), PLAIN),
    undefined,
  );
});

test("writeView expanded: every numbered line, no marker", () => {
  const long = { ...fruitWrite, content: Array(40).fill("x").join("\n") };
  const preview = hangingBlock(writeView, {}, result(long), PLAIN)!.split("\n");
  assert.equal(preview.length, 40);
  assert.equal(preview.at(-1), " 40 x");
});

test("editView call: the change counts as its one-line outcome, only for a change", () => {
  const args = { file_path: "/repo/a.ts" };
  const edit = context("Edit", { cwd: "/repo" });
  const changed = result({
    structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["+a", "+b", "-c"] }],
  });
  const failed = result({ structuredPatch: [divHunk] }, true);
  assert.deepEqual(
    renderedCallLines(editView, args, "one-line", edit, changed),
    ["Edit(a.ts) → +2 -1"],
  );
  assert.deepEqual(renderedCallLines(editView, args, "one-line", edit), [
    "Edit(a.ts)",
  ]);
  assert.deepEqual(
    renderedCallLines(editView, args, "one-line", edit, failed),
    ["Edit(a.ts) → error"],
  );
  for (const toolResult of [changed, undefined, failed]) {
    assert.deepEqual(
      renderedCallLines(editView, args, "collapsed", edit, toolResult),
      ["Edit(a.ts)"],
    );
  }
});

test("defaultToolView: expanded is the args beneath the call, then the content", () => {
  const args = { pattern: "x", glob: "*.ts" };
  const argsLines = (value: unknown): string[] =>
    JSON.stringify(value, null, 2)
      .split("\n")
      .map((line) => `   ${line}`);
  const output = result(undefined, false, "a\nb");
  assert.deepEqual(
    renderedCallLines(defaultToolView, args, "expanded", PLAIN, output).slice(
      1,
    ),
    argsLines(args),
  );
  assert.deepEqual(
    paragraphs(defaultToolView, args, output, "expanded", PLAIN),
    [{ part: "result", lines: ["a", "b"] }],
  );
  // Args the call shows in full are not repeated as JSON.
  const shownArgs = { pattern: "x" };
  assert.equal(
    renderedCallLines(defaultToolView, shownArgs, "expanded", PLAIN).length,
    1,
  );
  assert.equal(
    nextLevelShowsMore(defaultToolView, shownArgs, "collapsed", PLAIN),
    false,
  );
  // The one-line call flattens whitespace, so such values keep their
  // JSON.
  for (const pattern of ["a  b", " a", "a\tb", "a\nb"]) {
    const json = argsLines({ pattern });
    assert.deepEqual(
      renderedCallLines(defaultToolView, { pattern }, "expanded", PLAIN).slice(
        -json.length,
      ),
      json,
    );
  }
  // Pending: the args alone expanded, the call alone collapsed.
  assert.deepEqual(
    renderedCallLines(defaultToolView, args, "expanded", PLAIN).slice(1),
    argsLines(args),
  );
  assert.equal(
    renderedCallLines(defaultToolView, args, "collapsed", PLAIN).length,
    1,
  );
});

test("defaultToolView collapsed error: its first line; more shown expanded when lines are hidden", () => {
  const failed = (content: string): ToolResult =>
    result(undefined, true, content);
  assert.deepEqual(
    paragraphs(
      defaultToolView,
      undefined,
      failed("boom\nat x"),
      "collapsed",
      PLAIN,
    ),
    [{ part: "result", lines: ["boom"] }],
  );
  assert.equal(
    nextLevelShowsMore(
      defaultToolView,
      undefined,
      "collapsed",
      PLAIN,
      failed("boom\nat x"),
    ),
    true,
  );
  assert.equal(
    nextLevelShowsMore(
      defaultToolView,
      undefined,
      "collapsed",
      PLAIN,
      failed("boom"),
    ),
    false,
  );
});

test("readView expanded: the summary, then the file contents", () => {
  const args = { file_path: "/repo/a.ts" };
  const read = result({ type: "text", file: { numLines: 2 } }, false, "a\nb");
  assert.deepEqual(paragraphs(readView, args, read, "expanded", PLAIN), [
    { part: "result", lines: ["Read 2 lines"] },
    { part: "result", lines: ["a", "b"] },
  ]);
  assert.equal(
    nextLevelShowsMore(readView, args, "collapsed", PLAIN, read),
    true,
  );
});

test("webSearchView: quoted query in the call, Did N searches summary, no fold", () => {
  assert.deepEqual(
    renderedCallLines(
      webSearchView,
      { query: "latest node" },
      "collapsed",
      PLAIN,
    ),
    ['Web Search("latest node")'],
  );
  assert.equal(
    collapsedSummary(
      webSearchView,
      {},
      result({
        query: "q",
        results: [],
        durationSeconds: 3.96,
        searchCount: 1,
      }),
      PLAIN,
    ),
    "Did 1 search in 4s",
  );
  assert.equal(
    collapsedSummary(
      webSearchView,
      {},
      result({ durationSeconds: 10.2, searchCount: 2 }),
      PLAIN,
    ),
    "Did 2 searches in 10s",
  );
  assert.equal(collapsedSummary(webSearchView, {}, result({}), PLAIN), "");
  assert.equal(
    coalescedClause(webSearchView, {}, context("WebSearch"), result({})).phrase(
      2,
      PLAIN_STYLE,
    ),
    "used WebSearch 2 times",
  );
});

test("webSearchView expanded: the summary, then each link list and commentary", () => {
  const expanded = webSearchView.renderResult(
    { query: "q" },
    result({
      query: "q",
      results: [
        {
          tool_use_id: "s1",
          content: [
            { title: "Node 24", url: "https://nodejs.org/24" },
            { title: "Release notes", url: "https://nodejs.org/notes" },
          ],
        },
        "  Node 24 is the latest LTS.  ",
        { tool_use_id: "s2", content: [] },
        "",
      ],
      durationSeconds: 2,
      searchCount: 1,
    }),
    "expanded",
    PLAIN,
  );
  // Expanded has no next level: it shows everything.
  assert.equal(expanded.level, "expanded");
  assert.equal(expanded.nextLevelShowsMore, false);
  assert.deepEqual(
    expanded.paragraphs.map((paragraph) => paragraph.lines),
    [
      ["Did 1 search in 2s"],
      [
        "Node 24 — https://nodejs.org/24",
        "Release notes — https://nodejs.org/notes",
      ],
      ["Node 24 is the latest LTS."],
    ],
  );
  // Not the SDK's shape: the generic result body.
  assert.deepEqual(
    paragraphs(
      webSearchView,
      { query: "q" },
      result({}, false, "raw"),
      "expanded",
      PLAIN,
    ).map((paragraph) => paragraph.lines),
    [["raw"]],
  );
});

test("webSearchView collapsed: the hint's fact is whether results are hidden", () => {
  const collapsedShowsMore = (toolResult: ToolResult): boolean =>
    nextLevelShowsMore(
      webSearchView,
      { query: "q" },
      "collapsed",
      PLAIN,
      toolResult,
    );
  const searched = (results: unknown[]): ToolResult =>
    result({ results, durationSeconds: 1, searchCount: 1 });
  assert.equal(collapsedShowsMore(searched([])), false);
  assert.equal(collapsedShowsMore(searched(["commentary"])), true);
  assert.equal(collapsedShowsMore(result({}, false, "one")), false);
});

test("one-line nextLevelShowsMore: what collapsed adds to the row or pending call", () => {
  const oneLineShowsMore = (
    view: ToolView<unknown>,
    args: unknown,
    toolResult?: ToolResult,
  ): boolean => nextLevelShowsMore(view, args, "one-line", PLAIN, toolResult);
  // Pending: collapsed has no body beyond the same call.
  assert.equal(oneLineShowsMore(defaultToolView, { pattern: "x" }), false);
  assert.equal(oneLineShowsMore(bashView, { command: "ls" }), false);
  // A settled call's line keeps its arg and gives the outcome; collapsed
  // adds the arg only beneath a description.
  const output = result(undefined, false, "a\nb");
  assert.equal(
    oneLineShowsMore(defaultToolView, { pattern: "x" }, output),
    false,
  );
  assert.equal(
    oneLineShowsMore(bashView, { command: "ls", description: "List" }, output),
    true,
  );
  assert.equal(oneLineShowsMore(bashView, { command: "ls" }, output), false);
  // Pending Agent: collapsed shows the prompt's first line.
  assert.equal(
    oneLineShowsMore(agentView, { prompt: "Find it", subagent_type: "x" }),
    true,
  );
});

test("resultOutcome: ok, the one line, line and byte counts, or the error's first line", () => {
  assert.equal(resultOutcome(result(undefined, false, " \n\n")), "ok");
  assert.equal(resultOutcome(result(undefined, false, "done\n")), "done");
  assert.equal(
    resultOutcome(result(undefined, false, "a\né\n\n")),
    "2 lines, 6 bytes",
  );
  assert.equal(
    resultOutcome(result(undefined, true, "\nboom\ntrace")),
    "error: boom",
  );
  assert.equal(resultOutcome(result(undefined, true, "")), "error");
});

test("agentView: Done line from structured totals", () => {
  const structured = {
    totalToolUseCount: 2,
    totalTokens: 16_842,
    totalDurationMs: 14_400,
  };
  assert.equal(
    collapsedSummary(
      agentView,
      { description: "d" },
      result(structured),
      PLAIN,
    ),
    "Done (2 tool uses · 16.8k tokens · 14s)",
  );
  assert.equal(
    collapsedSummary(
      agentView,
      {},
      result({ ...structured, totalToolUseCount: 1, totalDurationMs: 90_000 }),
      PLAIN,
    ),
    "Done (1 tool use · 16.8k tokens · 1m 30s)",
  );
  assert.equal(collapsedSummary(agentView, {}, result({}), PLAIN), "");
  assert.deepEqual(
    renderedCallLines(
      agentView,
      { description: "Count files" },
      "collapsed",
      context("Agent"),
    ),
    ["Agent(Count files)"],
  );
});

test("styled output strips to the plain output, method by method", () => {
  const ansi = context("Tool", { cwd: "/repo", style: ANSI_STYLE });
  const plain = context("Tool", { cwd: "/repo" });
  const edit = result({
    structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["+a", "-b", " c"] }],
  });
  const write = result({
    ...fruitWrite,
    content: Array(12).fill("x").join("\n"),
  });
  const cases: [string, string][] = [
    [
      collapsedSummary(editView, {}, edit, ansi),
      collapsedSummary(editView, {}, edit, plain),
    ],
    [
      hangingBlock(editView, {}, edit, ansi)!,
      hangingBlock(editView, {}, edit, plain)!,
    ],
    [
      coalescedClause(editView, {}, ansi, result({})).phrase(2, ANSI_STYLE),
      coalescedClause(editView, {}, plain, result({})).phrase(2, PLAIN_STYLE),
    ],
    [
      collapsedSummary(
        readView,
        {},
        result({ type: "text", file: { numLines: 3 } }),
        ansi,
      ),
      collapsedSummary(
        readView,
        {},
        result({ type: "text", file: { numLines: 3 } }),
        plain,
      ),
    ],
    [
      coalescedClause(readView, {}, ansi, result({})).phrase(2, ANSI_STYLE),
      coalescedClause(readView, {}, plain, result({})).phrase(2, PLAIN_STYLE),
    ],
    [
      collapsedSummary(writeView, {}, write, ansi),
      collapsedSummary(writeView, {}, write, plain),
    ],
    [
      hangingBlock(writeView, {}, write, ansi)!,
      hangingBlock(writeView, {}, write, plain)!,
    ],
  ];
  for (const [styled, expected] of cases) {
    assert.notEqual(styled, expected);
    assert.equal(stripAnsi(styled), expected);
  }
});

test("askUserQuestionView: questions as the call's arg, answers as its outcome, hidden while pending", () => {
  const args = {
    questions: [
      {
        question: "Cats or dogs?",
        options: [{ label: "Cats" }, { label: "Dogs" }],
      },
      {
        question: "Which color?",
        options: [{ label: "Red" }, { label: "Blue" }],
      },
    ],
  };
  const arg = "· Cats or dogs? · Which color?";
  const ask = context("AskUserQuestion");
  assert.equal(askUserQuestionView.hiddenWhilePending, true);
  assert.deepEqual(
    renderedCallLines(askUserQuestionView, args, "one-line", ask),
    [`AskUserQuestion(${arg})`],
  );
  const answered = result({ answers: { "Cats or dogs?": "Dogs" } });
  assert.deepEqual(
    renderedCallLines(askUserQuestionView, args, "one-line", ask, answered),
    [`AskUserQuestion, user answered(${arg}) → Dogs`],
  );
  assert.equal(
    collapsedSummary(askUserQuestionView, args, answered, PLAIN),
    "· Cats or dogs? (Cats / Dogs)\n → Dogs\n· Which color? (Red / Blue)",
  );
  const declined = result(undefined, true, "rejected");
  assert.deepEqual(
    renderedCallLines(askUserQuestionView, args, "one-line", ask, declined),
    [`AskUserQuestion, user declined(${arg}) → error`],
  );
  assert.equal(
    collapsedSummary(askUserQuestionView, args, declined, PLAIN),
    "· Cats or dogs? (Cats / Dogs)\n· Which color? (Red / Blue)",
  );
});

test("askUserQuestionView: the user's notes follow the answer in full, aligned under it", () => {
  const args = {
    questions: [
      { question: "Cats or dogs?", options: [{ label: "Cats" }] },
      { question: "Which color?", options: [{ label: "Red" }] },
    ],
  };
  const answered = result({
    answers: { "Cats or dogs?": "Dogs", "Which color?": "Red" },
    annotations: {
      "Cats or dogs?": { notes: "big ones\nthat bark" },
      "Which color?": { notes: "" },
    },
  });
  assert.equal(
    collapsedSummary(askUserQuestionView, args, answered, PLAIN),
    "· Cats or dogs? (Cats)\n → Dogs\n   big ones\n   that bark\n· Which color? (Red)\n → Red",
  );
  assert.deepEqual(
    renderedCallLines(
      askUserQuestionView,
      args,
      "one-line",
      context("AskUserQuestion"),
      answered,
    ),
    [
      "AskUserQuestion, user answered(· Cats or dogs? · Which color?) → Dogs · Red",
    ],
  );
});

// Native claude's notes-without-an-option answer, as recorded in session
// d69ee703…: the answer is the placeholder "(notes only)".
test("askUserQuestionView: notes typed without choosing an option", () => {
  const args = {
    questions: [{ question: "What happened?", options: [{ label: "A" }] }],
  };
  const answered = result({
    answers: { "What happened?": "(notes only)" },
    annotations: {
      "What happened?": { notes: "This is typed in the notes field." },
    },
  });
  assert.equal(
    collapsedSummary(askUserQuestionView, args, answered, PLAIN),
    "· What happened? (A)\n → (notes only)\n   This is typed in the notes field.",
  );
});

test("askUserQuestionView: expanded shows descriptions and previews, then the answer", () => {
  const args = {
    questions: [
      {
        question: "Which library?",
        options: [
          { label: "date-fns", description: "Modular, functional" },
          {
            label: "luxon",
            description: "Immutable, timezone-aware",
            preview: 'DateTime.now().setZone("UTC")',
          },
          { label: "moment", description: 3, preview: null },
        ],
      },
    ],
  };
  const answered = result({
    answers: { "Which library?": "luxon" },
    annotations: { "Which library?": { notes: "needs timezone support" } },
  });
  assert.deepEqual(
    paragraphs(askUserQuestionView, args, answered, "expanded", PLAIN),
    [
      {
        part: "result",
        isConversation: true,
        lines: [
          "· Which library?",
          "   - date-fns: Modular, functional",
          "   - luxon: Immutable, timezone-aware",
          '       DateTime.now().setZone("UTC")',
          "   - moment",
          " → luxon",
          "   needs timezone support",
        ],
      },
    ],
  );
});

test("askUserQuestionView: a success without readable answers takes the generic body", () => {
  const args = {
    questions: [{ question: "Q?", options: [{ label: "A" }] }],
  };
  const unreadable = result(undefined, false, "User answered");
  for (const level of ["collapsed", "expanded"] as const) {
    assert.deepEqual(
      paragraphs(askUserQuestionView, args, unreadable, level, PLAIN),
      paragraphs(defaultToolView, args, unreadable, level, PLAIN),
    );
  }
});

test("askUserQuestionView: invalid input is flagged in the call with the CLI's error as summary", () => {
  const rejected = result(
    undefined,
    true,
    "<tool_use_error>InputValidationError: AskUserQuestion failed</tool_use_error>",
  );
  const unreadable = { questions: "nope" };
  // Readable by the view, but rejected by the CLI (no multiSelect).
  const readable = {
    questions: [
      {
        question: "Q?",
        header: "H",
        options: [{ label: "A" }, { label: "B" }],
      },
    ],
  };
  for (const args of [unreadable, readable]) {
    assert.deepEqual(
      renderedCallLines(
        askUserQuestionView,
        args,
        "one-line",
        context("AskUserQuestion"),
        rejected,
      ),
      [
        "AskUserQuestion (invalid input) → error: <tool_use_error>InputValidationError: AskUserQuestion failed</tool_use_error>",
      ],
    );
    assert.equal(
      collapsedSummary(askUserQuestionView, args, rejected, PLAIN),
      collapsedSummary(defaultToolView, args, rejected, PLAIN),
    );
  }
});

test("a pending call at coalesced gives its present-tense clause, apart from settled ones", () => {
  const cases: [ToolView<unknown>, string, string][] = [
    [readView, "Read", "reading 2 files"],
    [editView, "Edit", "editing 2 files"],
    [writeView, "Write", "writing 2 files"],
    [bashView, "Bash", "running 2 commands"],
    [agentView, "Agent", "running 2 agents"],
    [toolViewFor("Grep"), "Grep", "using Grep 2 times"],
  ];
  for (const [view, toolName, phrase] of cases) {
    const clause = coalescedClause(view, {}, context(toolName));
    assert.equal(clause.pending, true, toolName);
    assert.equal(clause.phrase(2, PLAIN_STYLE), phrase);
  }
});
