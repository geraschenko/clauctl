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
import { shownElement, showAtLevel, shownElements } from "./shown-element.ts";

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

test("showAtLevel: coalesced carries the element's clause", () => {
  const shown = showAtLevel(read(okResult), "coalesced");
  assert.ok(shown.level === "coalesced");
  assert.equal(shown.clause.amount, 1);
  assert.equal(shown.clause.pending, false);
});

test("showAtLevel: a failed call or result without a clause shows collapsed, so its error shows", () => {
  for (const element of [read(errorResult), readResult(errorResult)]) {
    assert.deepEqual(showAtLevel(element, "coalesced"), {
      element,
      level: "collapsed",
    });
  }
});

test("showAtLevel: any other element without a clause shows one-line", () => {
  assert.deepEqual(showAtLevel(other, "coalesced"), {
    element: other,
    level: "one-line",
  });
});

test("showAtLevel: a lines level is kept as given", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(showAtLevel(read(errorResult), level), {
      element: read(errorResult),
      level,
    });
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
