import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "./file.ts";
import { type ToolCall, trackToolCalls } from "./track-tool-calls.ts";

test("trackToolCalls records well-formed tool_use blocks only", () => {
  const call: SessionEntry = {
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", id: "t1", name: "Bash", input: {} },
        { type: "tool_use", id: 7, name: "Bad", input: {} },
        { type: "text", text: "hi" },
      ],
    },
  };
  const toolCalls = new Map<string, ToolCall>();
  trackToolCalls(call, toolCalls);
  trackToolCalls({ type: "user", message: { content: "x" } }, toolCalls);
  assert.deepEqual([...toolCalls], [["t1", { name: "Bash", input: {} }]]);
});
