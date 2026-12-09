import assert from "node:assert/strict";
import { test } from "node:test";
import { stripAnsi } from "../../../core/generated/text.ts";
import { MARKDOWN_THEME, PLAIN_STYLE } from "../../style/index.ts";
import type { ToolResult } from "../../element/index.ts";
import type { ToolViewContext } from "./tool-view.ts";
import { toolViewFor } from "./tool-view-for.ts";

const subagentHandbackView = toolViewFor("SubagentHandback");

function context(overrides: Partial<ToolViewContext> = {}): ToolViewContext {
  return {
    style: PLAIN_STYLE,
    width: 80,
    markdownTheme: undefined,
    hyperlinks: false,
    cwd: undefined,
    toolName: "SubagentHandback",
    ...overrides,
  };
}

/** The tool's success result (claude 2.1.337's wording). */
const DELIVERED: ToolResult = {
  toolUseId: "t",
  content: "Report delivered to your caller.",
  isError: false,
  toolUseResult: { success: true, message: "Report delivered to your caller." },
};

const LONG_REPORT = {
  message: [
    "## Findings",
    "",
    "- the **cache** misses",
    "- the index is stale",
    "- the lock is held",
    "- the retry never fires",
  ].join("\n"),
};

test("subagentHandbackView one-line: the tool's name and the result's outcome", () => {
  const call = subagentHandbackView.render(
    LONG_REPORT,
    "one-line",
    context(),
    DELIVERED,
  );
  assert.deepEqual(call.lines, [
    "SubagentHandback → Report delivered to your caller.",
  ]);
  assert.equal(call.nextLevelShowsMore, true);
});

test("subagentHandbackView collapsed: the report's first lines as call detail, then the result", () => {
  const call = subagentHandbackView.render(
    LONG_REPORT,
    "collapsed",
    context(),
    DELIVERED,
  );
  assert.deepEqual(call.lines, [
    "SubagentHandback",
    "   ## Findings",
    "   ",
    "   - the **cache** misses",
    "   - the index is stale",
    "   - the lock is held",
  ]);
  assert.equal(call.nextLevelShowsMore, true);
  assert.deepEqual(
    subagentHandbackView
      .renderResult(LONG_REPORT, DELIVERED, "collapsed", context())
      .paragraphs.map((paragraph) => paragraph.lines),
    [["Report delivered to your caller."]],
  );
});

test("subagentHandbackView expanded: the whole report", () => {
  const call = subagentHandbackView.render(
    LONG_REPORT,
    "expanded",
    context(),
    DELIVERED,
  );
  assert.equal(call.lines.at(-1), "   - the retry never fires");
});

test("subagentHandbackView: the report renders as markdown under a markdown theme", () => {
  const call = subagentHandbackView.render(
    { message: "Found it: **cache** misses." },
    "collapsed",
    context({ markdownTheme: MARKDOWN_THEME }),
    DELIVERED,
  );
  const [, report] = call.lines;
  assert.equal(stripAnsi(report ?? ""), "   Found it: cache misses.");
  assert.ok(report?.includes(MARKDOWN_THEME.bold("cache")));
  assert.equal(call.nextLevelShowsMore, false);
});

test("subagentHandbackView pending: the header and the report", () => {
  const call = subagentHandbackView.render(
    { message: "done" },
    "collapsed",
    context(),
  );
  assert.deepEqual(call.lines, ["SubagentHandback", "   done"]);
});
