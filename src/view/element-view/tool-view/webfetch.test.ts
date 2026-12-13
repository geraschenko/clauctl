import assert from "node:assert/strict";
import { test } from "node:test";
import { stripAnsi } from "../../../core/generated/text.ts";
import { ANSI_STYLE, PLAIN_STYLE } from "../../style/index.ts";
import type { ToolResult } from "../../element/index.ts";
import type { LinesLevel } from "../expansion-level.ts";
import type { ToolViewContext } from "./tool-view.ts";
import { toolViewFor } from "./tool-view-for.ts";
import { fetchedSize } from "./webfetch.ts";

const webFetchView = toolViewFor("WebFetch");

function context(overrides: Partial<ToolViewContext> = {}): ToolViewContext {
  return {
    style: PLAIN_STYLE,
    width: 200,
    markdownTheme: undefined,
    hyperlinks: false,
    cwd: undefined,
    toolName: "WebFetch",
    ...overrides,
  };
}

const ARGS = { url: "https://example.com", prompt: "What is the heading?" };

/** The SDK's WebFetchOutput as the web-fetch capture's session holds it. */
function webFetchResult(overrides: Record<string, unknown> = {}): ToolResult {
  return {
    toolUseId: "t",
    content: "Example Domain",
    isError: false,
    toolUseResult: {
      bytes: 577,
      code: 200,
      codeText: "OK",
      result: "Example Domain",
      durationMs: 1040,
      url: "https://example.com",
      ...overrides,
    },
  };
}

function webFetchCallLines(
  args: unknown,
  level: LinesLevel,
  toolContext = context(),
): readonly string[] {
  return webFetchView.render(args, level, toolContext).lines;
}

function resultLines(
  toolResult: ToolResult,
  level: "collapsed" | "expanded",
  toolContext = context(),
): readonly (readonly string[])[] {
  return webFetchView
    .renderResult(ARGS, toolResult, level, toolContext)
    .paragraphs.map((paragraph) => paragraph.lines);
}

test("webFetchView call: Fetch(url), claude's verbose arguments when expanded", () => {
  assert.deepEqual(webFetchCallLines(ARGS, "collapsed"), [
    "Fetch(https://example.com)",
  ]);
  assert.deepEqual(webFetchCallLines(ARGS, "expanded"), [
    'Fetch(url: "https://example.com", prompt: "What is the heading?")',
  ]);
  assert.deepEqual(webFetchCallLines({ ...ARGS, offset: 4000 }, "expanded"), [
    'Fetch(url: "https://example.com", prompt: "What is the heading?", offset: 4000)',
  ]);
  assert.deepEqual(webFetchCallLines({}, "collapsed"), ["Fetch"]);
});

test("webFetchView call: the URL is an OSC 8 link under hyperlinks", () => {
  const [line] = webFetchCallLines(
    ARGS,
    "collapsed",
    context({ hyperlinks: true }),
  );
  assert.equal(
    line,
    "Fetch(\u001b]8;;https://example.com/\u001b\\https://example.com\u001b]8;;\u001b\\)",
  );
});

test("webFetchView result: Received <size> (<status>), the page text when expanded", () => {
  assert.deepEqual(resultLines(webFetchResult(), "collapsed"), [
    ["Received 577 bytes (200 OK)"],
  ]);
  assert.deepEqual(resultLines(webFetchResult(), "expanded"), [
    ["Received 577 bytes (200 OK)"],
    ["Example Domain"],
  ]);
  // The size is bold, as claude's is.
  const [[styled]] = resultLines(
    webFetchResult(),
    "collapsed",
    context({ style: ANSI_STYLE }),
  ) as [[string]];
  assert.equal(styled, `Received ${ANSI_STYLE.bold("577 bytes")} (200 OK)`);
  assert.equal(stripAnsi(styled), "Received 577 bytes (200 OK)");
  // A status without its text is left out.
  assert.deepEqual(
    resultLines(webFetchResult({ codeText: undefined }), "collapsed"),
    [["Received 577 bytes"]],
  );
});

test("webFetchView result: not the SDK's shape, or an error, takes the generic body", () => {
  const raw: ToolResult = {
    toolUseId: "t",
    content: "raw",
    isError: false,
    toolUseResult: {},
  };
  assert.deepEqual(resultLines(raw, "collapsed"), [["raw"]]);
  const failed: ToolResult = {
    ...webFetchResult(),
    content: "boom",
    isError: true,
  };
  assert.deepEqual(resultLines(failed, "expanded"), [["boom"]]);
});

test("webFetchView collapsed: the hint's fact is whether expanded adds the prompt or page text", () => {
  const showsMore = (args: unknown, toolResult?: ToolResult): boolean => {
    const call = webFetchView.render(args, "collapsed", context(), toolResult);
    return (
      call.nextLevelShowsMore ||
      (toolResult !== undefined &&
        webFetchView.renderResult(args, toolResult, "collapsed", context())
          .nextLevelShowsMore)
    );
  };
  const bare = { url: "https://example.com" };
  assert.equal(showsMore(bare, webFetchResult({ result: "" })), false);
  assert.equal(showsMore(bare, webFetchResult()), true);
  assert.equal(showsMore(ARGS, webFetchResult({ result: "" })), true);
  // Pending: expanded adds the prompt.
  assert.equal(showsMore(ARGS), true);
  assert.equal(showsMore(bare), false);
});

test("fetchedSize: bytes below 1 KiB, then one decimal without a trailing .0", () => {
  assert.equal(fetchedSize(577), "577 bytes");
  assert.equal(fetchedSize(1023), "1023 bytes");
  assert.equal(fetchedSize(1024), "1KB");
  assert.equal(fetchedSize(1536), "1.5KB");
  assert.equal(fetchedSize(2 * 1024 * 1024), "2MB");
  assert.equal(fetchedSize(3 * 1024 ** 4), "3072GB");
});
