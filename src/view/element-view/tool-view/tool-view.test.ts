import assert from "node:assert/strict";
import { test } from "node:test";
import { homedir } from "node:os";
import type { RenderToolResult } from "../../render-types.ts";
import { stripAnsi } from "../../../core/generated/text.ts";
import { ANSI_STYLE, PLAIN_STYLE } from "../../style.ts";
import { abbreviatePath } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  collapsedOutputSummary,
  resultSummaryHeader,
} from "./shared-renderings.ts";
import type { ToolRendering, ToolView, ToolViewContext } from "./tool-view.ts";
import { toolViewFor } from "./tool-view-for.ts";
import type { CoalescedClause } from "../view-rendering.ts";
import { renderingBody, renderingHeader } from "../view-rendering.ts";

const PLAIN = { cwd: undefined, style: PLAIN_STYLE, toolName: "Tool" };
const REPO = { cwd: "/repo", style: PLAIN_STYLE, toolName: "Tool" };

// Tests exercise views through toolViewFor — the erased ToolView<unknown>
// shape callers use — so fixture args need no generated-type ceremony.
const agentView = toolViewFor("Agent");
const askUserQuestionView = toolViewFor("AskUserQuestion");
const bashView = toolViewFor("Bash");
const editView = toolViewFor("Edit");
const readView = toolViewFor("Read");
const webSearchView = toolViewFor("WebSearch");
const writeView = toolViewFor("Write");

/** A one-line or collapsed rendering's `nextLevelShowsMore`. */
function nextLevelShowsMore(rendering: ToolRendering): boolean {
  assert.ok(
    rendering.level === "one-line" || rendering.level === "collapsed",
    rendering.level,
  );
  return rendering.nextLevelShowsMore;
}

/** A coalesced rendering's clause. */
function coalescedClause(rendering: ToolRendering): CoalescedClause {
  assert.ok(rendering.level === "coalesced", rendering.level);
  return rendering.coalescedClause;
}

/** The collapsed body's first block: the view's collapsed summary. */
function collapsedSummary(
  view: ToolView<unknown>,
  args: unknown,
  toolResult: RenderToolResult | undefined,
  context: ToolViewContext,
): string {
  return (
    renderingBody(view.render(args, "collapsed", context, toolResult))[0]
      ?.text ?? ""
  );
}

/** The collapsed body's plain block (Edit's diff, Write's preview). */
function hangingBlock(
  view: ToolView<unknown>,
  args: unknown,
  toolResult: RenderToolResult,
  context: ToolViewContext,
): string | undefined {
  return renderingBody(view.render(args, "expanded", context, toolResult)).find(
    (block) => block.kind === "plain",
  )?.text;
}

function result(
  toolUseResult: unknown,
  isError = false,
  content = "",
): RenderToolResult {
  return { toolCallId: "t", content, isError, toolUseResult };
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
  assert.notEqual(toolViewFor("Edit"), defaultToolView);
  assert.notEqual(toolViewFor("Agent"), defaultToolView);
  assert.equal(toolViewFor("Grep"), defaultToolView);
  assert.equal(toolViewFor("mcp__foo__bar"), defaultToolView);
  assert.equal(toolViewFor("toString"), defaultToolView);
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
  assert.deepEqual(
    renderingHeader(defaultToolView.render({}, "collapsed", PLAIN)),
    {},
  );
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
  const clause = coalescedClause(
    readView.render({}, "coalesced", PLAIN, result({})),
  );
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

test("bashView header: description and command as separate parts", () => {
  assert.deepEqual(
    renderingHeader(
      bashView.render(
        { description: "List files", command: "ls -la" },
        "collapsed",
        PLAIN,
      ),
    ),
    { description: "List files", arg: "ls -la" },
  );
  assert.deepEqual(
    renderingHeader(bashView.render({ command: "ls" }, "collapsed", PLAIN)),
    {
      description: undefined,
      arg: "ls",
    },
  );
  assert.deepEqual(
    renderingHeader(bashView.render("nope", "collapsed", PLAIN)),
    {
      description: undefined,
      arg: undefined,
    },
  );
});

test("readView header: abbreviated path with the offset/limit range", () => {
  const header = (args: unknown) =>
    renderingHeader(readView.render(args, "collapsed", REPO))?.arg;
  assert.equal(header({ file_path: "/repo/a.ts" }), "a.ts");
  assert.equal(
    header({ file_path: "/repo/a.ts", offset: 10, limit: 5 }),
    "a.ts:10-14",
  );
  assert.equal(header({ file_path: "/repo/a.ts", offset: 10 }), "a.ts:10-");
  assert.equal(header({ file_path: "/repo/a.ts", limit: 5 }), "a.ts:1-5");
  assert.equal(header({ file_path: "/repo/a.ts", pages: "1-3" }), "a.ts");
  assert.deepEqual(renderingHeader(readView.render({}, "collapsed", REPO)), {});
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
    collapsedSummary(writeView, {}, result(fruitWrite), {
      cwd: "/home/anton/.cache/clauctl-tui-parity/workdir/readonly-fold",
      style: PLAIN_STYLE,
      toolName: "Read",
    }),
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
      { cwd: "/some/cwd", style: PLAIN_STYLE, toolName: "Tool" },
    ),
    "Wrote 2 lines to fruit.txt",
  );
  assert.equal(
    collapsedSummary(
      writeView,
      {},
      result({ ...fruitWrite, filePath: "./fruit.txt" }),
      { cwd: "/some/cwd", style: PLAIN_STYLE, toolName: "Tool" },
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
    renderingBody(writeView.render({}, "collapsed", PLAIN, result(fruitWrite))),
    [{ text: "Wrote 2 lines to /home/anton/fruit.txt", kind: "result" }],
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
  const preview = renderingBody(
    writeView.render({}, "expanded", PLAIN, result(long)),
  )
    .find((block) => block.kind === "plain")!
    .text.split("\n");
  assert.equal(preview.length, 40);
  assert.equal(preview.at(-1), " 40 x");
});

test("editView header: the change counts as its outcome, only for a change", () => {
  const args = { file_path: "/repo/a.ts" };
  const changed = result({
    structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["+a", "+b", "-c"] }],
  });
  assert.deepEqual(
    renderingHeader(editView.render(args, "collapsed", REPO, changed)),
    {
      arg: "a.ts",
      outcome: "+2 -1",
    },
  );
  assert.deepEqual(renderingHeader(editView.render(args, "collapsed", REPO)), {
    arg: "a.ts",
  });
  assert.deepEqual(
    renderingHeader(
      editView.render(
        args,
        "collapsed",
        REPO,
        result({ structuredPatch: [divHunk] }, true),
      ),
    ),
    { arg: "a.ts" },
  );
});

test("defaultToolView body: expanded is the args then the content", () => {
  const args = { pattern: "x", glob: "*.ts" };
  assert.deepEqual(
    renderingBody(
      defaultToolView.render(
        args,
        "expanded",
        PLAIN,
        result(undefined, false, "a\nb"),
      ),
    ),
    [
      {
        text: '{\n  "pattern": "x",\n  "glob": "*.ts"\n}\n\na\nb',
        kind: "result",
      },
    ],
  );
  // Args the header shows in full are not repeated as JSON.
  const shownArgs = { pattern: "x" };
  assert.deepEqual(
    renderingBody(defaultToolView.render(shownArgs, "expanded", PLAIN)),
    [],
  );
  assert.equal(
    nextLevelShowsMore(defaultToolView.render(shownArgs, "collapsed", PLAIN)),
    false,
  );
  // The header flattens whitespace, so such values keep their JSON.
  for (const pattern of ["a  b", " a", "a\tb", "a\nb"]) {
    assert.deepEqual(
      renderingBody(defaultToolView.render({ pattern }, "expanded", PLAIN)),
      [{ text: JSON.stringify({ pattern }, null, 2), kind: "result" }],
    );
  }
  // Pending: the args alone expanded, nothing collapsed.
  assert.deepEqual(
    renderingBody(defaultToolView.render(args, "expanded", PLAIN)),
    [{ text: '{\n  "pattern": "x",\n  "glob": "*.ts"\n}', kind: "result" }],
  );
  assert.deepEqual(
    renderingBody(defaultToolView.render(args, "collapsed", PLAIN)),
    [],
  );
});

test("defaultToolView collapsed error: its first line; more shown expanded when lines are hidden", () => {
  const collapsed = (content: string) =>
    defaultToolView.render(
      undefined,
      "collapsed",
      PLAIN,
      result(undefined, true, content),
    );
  assert.deepEqual(renderingBody(collapsed("boom\nat x")), [
    { text: "boom", kind: "result" },
  ]);
  assert.equal(nextLevelShowsMore(collapsed("boom\nat x")), true);
  assert.equal(nextLevelShowsMore(collapsed("boom")), false);
});

test("readView expanded: the summary, then the file contents", () => {
  const args = { file_path: "/repo/a.ts" };
  const read = result({ type: "text", file: { numLines: 2 } }, false, "a\nb");
  assert.deepEqual(
    renderingBody(readView.render(args, "expanded", PLAIN, read)),
    [
      { text: "Read 2 lines", kind: "result" },
      { text: "a\nb", kind: "result" },
    ],
  );
  assert.equal(
    nextLevelShowsMore(readView.render(args, "collapsed", PLAIN, read)),
    true,
  );
});

test("webSearchView: quoted query header, Did N searches summary, no fold", () => {
  assert.equal(
    renderingHeader(
      webSearchView.render({ query: "latest node" }, "collapsed", PLAIN),
    )?.arg,
    '"latest node"',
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
    coalescedClause(
      webSearchView.render(
        {},
        "coalesced",
        { ...PLAIN, toolName: "WebSearch" },
        result({}),
      ),
    ).phrase(2, PLAIN_STYLE),
    "used WebSearch 2 times",
  );
});

test("webSearchView expanded: the summary, then each link list and commentary", () => {
  const rendering = webSearchView.render(
    { query: "q" },
    "expanded",
    PLAIN,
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
  );
  // Expanded has no next level: it shows everything.
  assert.ok(rendering.level === "expanded", rendering.level);
  assert.deepEqual(
    rendering.body.map((block) => block.text),
    [
      "Did 1 search in 2s",
      "Node 24 — https://nodejs.org/24\nRelease notes — https://nodejs.org/notes",
      "Node 24 is the latest LTS.",
    ],
  );
  // Not the SDK's shape: the generic result body.
  assert.deepEqual(
    renderingBody(
      webSearchView.render(
        { query: "q" },
        "expanded",
        PLAIN,
        result({}, false, "raw"),
      ),
    ).map((block) => block.text),
    ["raw"],
  );
});

test("webSearchView collapsed: the hint's fact is whether results are hidden", () => {
  const collapsedShowsMore = (results: unknown[]): boolean =>
    nextLevelShowsMore(
      webSearchView.render(
        { query: "q" },
        "collapsed",
        PLAIN,
        result({ results, durationSeconds: 1, searchCount: 1 }),
      ),
    );
  assert.equal(collapsedShowsMore([]), false);
  assert.equal(collapsedShowsMore(["commentary"]), true);
  assert.equal(
    nextLevelShowsMore(
      webSearchView.render(
        { query: "q" },
        "collapsed",
        PLAIN,
        result({}, false, "one"),
      ),
    ),
    false,
  );
});

test("one-line nextLevelShowsMore: what collapsed adds to the row or pending header", () => {
  const oneLineShowsMore = (
    view: ToolView<unknown>,
    args: unknown,
    toolResult?: RenderToolResult,
  ): boolean =>
    nextLevelShowsMore(view.render(args, "one-line", PLAIN, toolResult));
  // Pending: collapsed has no body beyond the same header.
  assert.equal(oneLineShowsMore(defaultToolView, { pattern: "x" }), false);
  assert.equal(oneLineShowsMore(bashView, { command: "ls" }), false);
  // A result row omits the call's arg, but an argless call adds nothing.
  const output = result(undefined, false, "a\nb");
  assert.equal(
    oneLineShowsMore(defaultToolView, { pattern: "x" }, output),
    true,
  );
  assert.equal(oneLineShowsMore(defaultToolView, {}, output), false);
  // Pending Agent: collapsed shows the prompt's first line.
  assert.equal(
    oneLineShowsMore(agentView, { prompt: "Find it", subagent_type: "x" }),
    true,
  );
});

test("resultSummaryHeader: ok, the one line, line and byte counts, or the error's first line", () => {
  assert.deepEqual(resultSummaryHeader(result(undefined, false, " \n\n")), {
    arg: "ok",
  });
  assert.deepEqual(resultSummaryHeader(result(undefined, false, "done\n")), {
    arg: "done",
  });
  assert.deepEqual(resultSummaryHeader(result(undefined, false, "a\né\n\n")), {
    arg: "2 lines, 6 bytes",
  });
  assert.deepEqual(
    resultSummaryHeader(result(undefined, true, "\nboom\ntrace")),
    { outcome: "error: boom" },
  );
  assert.deepEqual(resultSummaryHeader(result(undefined, true, "")), {
    outcome: "error",
  });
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
  assert.equal(
    renderingHeader(
      agentView.render({ description: "Count files" }, "collapsed", PLAIN),
    )?.arg,
    "Count files",
  );
});

test("styled output strips to the plain output, method by method", () => {
  const ansi = { cwd: "/repo", style: ANSI_STYLE, toolName: "Tool" };
  const plain = { cwd: "/repo", style: PLAIN_STYLE, toolName: "Tool" };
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
      coalescedClause(
        editView.render({}, "coalesced", ansi, result({})),
      ).phrase(2, ANSI_STYLE),
      coalescedClause(
        editView.render({}, "coalesced", plain, result({})),
      ).phrase(2, PLAIN_STYLE),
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
      coalescedClause(
        readView.render({}, "coalesced", ansi, result({})),
      ).phrase(2, ANSI_STYLE),
      coalescedClause(
        readView.render({}, "coalesced", plain, result({})),
      ).phrase(2, PLAIN_STYLE),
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

test("askUserQuestionView: questions as the header arg, answers as its outcome, hidden while pending", () => {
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
  assert.equal(askUserQuestionView.hiddenWhilePending, true);
  assert.deepEqual(
    renderingHeader(askUserQuestionView.render(args, "one-line", PLAIN)),
    {
      arg,
    },
  );
  assert.equal(
    collapsedSummary(askUserQuestionView, args, undefined, PLAIN),
    "· Cats or dogs? (Cats / Dogs)\n· Which color? (Red / Blue)",
  );
  const answered = result({ answers: { "Cats or dogs?": "Dogs" } });
  assert.deepEqual(
    renderingHeader(
      askUserQuestionView.render(args, "one-line", PLAIN, answered),
    ),
    {
      name: "AskUserQuestion, user answered",
      arg,
      outcome: "Dogs",
    },
  );
  assert.equal(
    collapsedSummary(askUserQuestionView, args, answered, PLAIN),
    "· Cats or dogs? (Cats / Dogs)\n → Dogs\n· Which color? (Red / Blue)",
  );
  const declined = result(undefined, true, "rejected");
  assert.deepEqual(
    renderingHeader(
      askUserQuestionView.render(args, "one-line", PLAIN, declined),
    ),
    {
      name: "AskUserQuestion, user declined",
      arg,
    },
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
  assert.equal(
    renderingHeader(
      askUserQuestionView.render(args, "one-line", PLAIN, answered),
    )?.outcome,
    "Dogs · Red",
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
    renderingBody(
      askUserQuestionView.render(args, "expanded", PLAIN, answered),
    ),
    [
      {
        kind: "result",
        isConversation: true,
        text: [
          "· Which library?",
          "   - date-fns: Modular, functional",
          "   - luxon: Immutable, timezone-aware",
          '       DateTime.now().setZone("UTC")',
          "   - moment",
          " → luxon",
          "   needs timezone support",
        ].join("\n"),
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
      renderingBody(askUserQuestionView.render(args, level, PLAIN, unreadable)),
      renderingBody(defaultToolView.render(args, level, PLAIN, unreadable)),
    );
  }
});

test("askUserQuestionView: invalid input is flagged in the header with the CLI's error as summary", () => {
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
      renderingHeader(
        askUserQuestionView.render(args, "one-line", PLAIN, rejected),
      ),
      {
        name: "AskUserQuestion (invalid input)",
        outcome:
          "error: <tool_use_error>InputValidationError: AskUserQuestion failed</tool_use_error>",
      },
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
    const clause = coalescedClause(
      view.render({}, "coalesced", { ...PLAIN, toolName }),
    );
    assert.equal(clause.pending, true, toolName);
    assert.equal(clause.phrase(2, PLAIN_STYLE), phrase);
  }
});
