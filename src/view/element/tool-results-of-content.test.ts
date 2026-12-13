import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageParam } from "@anthropic-ai/sdk/resources";
import { toolResultsOfContent } from "./tool-results-of-content.ts";

const asUserContent = (content: string | unknown[]): MessageParam["content"] =>
  content as MessageParam["content"];

test("toolResultsOfContent keeps each result's content as sent", () => {
  const results = toolResultsOfContent(
    asUserContent([
      {
        type: "tool_result",
        tool_use_id: "tu_1",
        content: "plain output",
      },
      {
        type: "tool_result",
        tool_use_id: "tu_2",
        is_error: true,
        content: [
          { type: "text", text: "line one" },
          { type: "image", source: {} },
          { type: "text", text: "line two" },
        ],
      },
    ]),
    undefined,
  );
  assert.deepEqual(results, [
    {
      toolUseId: "tu_1",
      content: "plain output",
      isError: false,
      toolUseResult: undefined,
    },
    {
      toolUseId: "tu_2",
      content: [
        { type: "text", text: "line one" },
        { type: "image", source: {} },
        { type: "text", text: "line two" },
      ],
      isError: true,
      toolUseResult: undefined,
    },
  ]);
});

test("toolResultsOfContent attributes the structured result only to a sole tool_result block", () => {
  const structured = { answers: {} };
  const valid = { type: "tool_result", tool_use_id: "tu_1", content: "x" };
  assert.equal(
    toolResultsOfContent(asUserContent([valid]), structured)[0]?.toolUseResult,
    structured,
  );
  // A malformed second block (no id) still makes the attribution ambiguous.
  const results = toolResultsOfContent(
    asUserContent([valid, { type: "tool_result", content: "y" }]),
    structured,
  );
  assert.equal(results.length, 1);
  assert.equal(results[0]?.toolUseResult, undefined);
});

test("toolResultsOfContent is empty for plain user turns", () => {
  assert.deepEqual(
    toolResultsOfContent(asUserContent("just text"), undefined),
    [],
  );
  assert.deepEqual(
    toolResultsOfContent(
      asUserContent([{ type: "text", text: "hi" }]),
      undefined,
    ),
    [],
  );
});
