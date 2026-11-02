import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type {
  ApiMessageFacts,
  ThinkingElement,
  ToolElement,
} from "../view/element/index.ts";
import { elementOutput } from "./element-output.ts";

const apiMessageFacts: ApiMessageFacts = {
  id: "m",
  usage: {
    input_tokens: 1,
    output_tokens: 1,
    output_tokens_details: { thinking_tokens: 12 },
  } as unknown as BetaUsage,
  stopReason: "end_turn",
};

const readCall: ToolElement = {
  kind: "tool",
  toolCallId: "t1",
  apiMessageFacts,
  call: { name: "Read", input: { file_path: "/a.ts" } },
  cwd: undefined,
  hookContexts: [],
};

test("elementOutput: a coalesced rendering gives its clause", () => {
  const output = elementOutput(readCall, "coalesced", 100);
  assert.equal(output.kind, "clause");
});

test("elementOutput: a headered level gives lines at the rendered level", () => {
  const thinking: ThinkingElement = {
    kind: "thinking",
    text: "hmm",
    apiMessageFacts,
  };
  const output = elementOutput(thinking, "collapsed", 100);
  assert.deepEqual(output, {
    kind: "lines",
    level: "collapsed",
    lines: ["[thinking] Thought for 12 tokens", "hmm"],
  });
});

test("elementOutput: a declined coalesced call gives its lines (an error result)", () => {
  const output = elementOutput(
    {
      ...readCall,
      result: {
        toolUseId: "t1",
        content: "boom",
        isError: true,
        toolUseResult: undefined,
      },
    },
    "coalesced",
    100,
  );
  assert.equal(output.kind, "lines");
});

test("elementOutput: a one-line header is cut to the width with an ellipsis", () => {
  const output = elementOutput(
    { kind: "assistantText", text: "x".repeat(150), apiMessageFacts },
    "one-line",
    100,
  );
  assert.deepEqual(output, {
    kind: "lines",
    level: "one-line",
    lines: [`${"x".repeat(DEFAULT_FORMAT_WIDTH - 1)}…`],
  });
});
