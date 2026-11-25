import assert from "node:assert/strict";
import { test } from "node:test";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type {
  Element,
  ToolElement,
  ToolResult,
  ToolResultElement,
} from "../element/index.ts";
import type { ExpansionLevel } from "./expansion-level.ts";
import {
  shownElement,
  showAtLevel,
  shownElements,
  shownTool,
} from "./show-at-level.ts";

const okResult: ToolResult = {
  toolUseId: "t1",
  content: "ok",
  isError: false,
  toolUseResult: undefined,
};
const errorResult: ToolResult = { ...okResult, content: "boom", isError: true };

const read = (result: ToolResult | undefined): ToolElement => ({
  kind: "tool",
  toolCallId: "t1",
  apiMessageFacts: undefined,
  call: { name: "Read", input: { file_path: "/a.ts" } },
  cwd: undefined,
  ...(result !== undefined && { result }),
  hookOutputs: [],
});

const readResult = (result: ToolResult): ToolResultElement => ({
  kind: "toolResult",
  call: { name: "Read", input: { file_path: "/a.ts" } },
  cwd: undefined,
  result,
});

const other: Element = { kind: "other", summary: "system: hook ran" };

const constantLevelOf = (level: ExpansionLevel) => (): ExpansionLevel => level;

test("shownTool: coalesced carries the call's clause", () => {
  const shown = shownTool(
    read(okResult),
    "coalesced",
    constantLevelOf("coalesced"),
  );
  assert.ok(shown.level === "coalesced");
  assert.equal(shown.clause.amount, 1);
  assert.equal(shown.clause.pending, false);
});

test("a failed call or result without a clause shows collapsed, so its error shows", () => {
  const failedCall = read(errorResult);
  assert.deepEqual(
    shownTool(failedCall, "coalesced", constantLevelOf("coalesced")),
    { element: failedCall, level: "collapsed", hookOutputs: [] },
  );
  const failedResult = readResult(errorResult);
  assert.deepEqual(showAtLevel(failedResult, "coalesced"), {
    element: failedResult,
    level: "collapsed",
  });
});

test("showAtLevel: any other element without a clause shows one-line", () => {
  assert.deepEqual(showAtLevel(other, "coalesced"), {
    element: other,
    level: "one-line",
  });
});

test("shownTool: a lines level is kept as given", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      shownTool(read(errorResult), level, constantLevelOf("expanded")),
      { element: read(errorResult), level, hookOutputs: [] },
    );
  }
});

test("shownElement: hidden is undefined; otherwise elementLevel's level, raises included", () => {
  assert.equal(shownElement(other, constantLevelOf("hidden")), undefined);
  const feedback = {
    ...read(okResult),
    hookOutputs: [
      {
        hookName: "PostToolUse:Read",
        hookEvent: "PostToolUse",
        toolUseId: "t1",
        detail: { kind: "context", content: [allowFeedbackContext("thanks")] },
      },
    ],
  } satisfies ToolElement;
  assert.deepEqual(shownElement(feedback, constantLevelOf("coalesced")), {
    element: feedback,
    level: "collapsed",
    // Allow feedback at its own level; coalesced shows one-line.
    hookOutputs: [{ hookOutput: feedback.hookOutputs[0], level: "one-line" }],
  });
});

test("shownElements: hidden elements are dropped, the rest keep their order", () => {
  const elements = [read(okResult), other, read(errorResult)];
  assert.deepEqual(
    shownElements(elements, (kind) =>
      kind.kind === "other" ? "hidden" : "collapsed",
    ).map((shown) => shown.element),
    [read(okResult), read(errorResult)],
  );
});
