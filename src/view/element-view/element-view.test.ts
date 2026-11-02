import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type {
  ApiMessageFacts,
  CompactBoundaryElement,
  ThinkingElement,
} from "../element/index.ts";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import { PLAIN_STYLE } from "../style/index.ts";
import { coalescedLine } from "./coalesced-line.ts";
import { elementView, type PresentationContext } from "./element-view.ts";
import { oneLineHeader } from "./tool-view/index.ts";
import { renderingBody, renderingHeader } from "./view-rendering.ts";

const CONTEXT: PresentationContext = { style: PLAIN_STYLE, maxChars: 80 };

function apiMessageFacts(
  id: string,
  thinkingTokens: number | undefined,
  stopReason: string | null = "end_turn",
): ApiMessageFacts {
  const usage = {
    input_tokens: 1,
    output_tokens: 1,
    output_tokens_details:
      thinkingTokens === undefined ? null : { thinking_tokens: thinkingTokens },
  } as unknown as BetaUsage;
  return { id, usage, stopReason };
}

const thinking = (
  text: string,
  message: ApiMessageFacts,
  thinkingSeconds?: number,
): ThinkingElement => ({
  kind: "thinking",
  text,
  ...(thinkingSeconds !== undefined && { thinkingSeconds }),
  apiMessageFacts: message,
});

test("thinking headers give the message's tokens and the block's whole seconds, each where known", () => {
  const header = (
    message: ApiMessageFacts,
    thinkingSeconds?: number,
  ): string | undefined =>
    renderingHeader(
      elementView.render(
        thinking("hmm", message, thinkingSeconds),
        "one-line",
        CONTEXT,
      ),
    );
  assert.equal(
    header(apiMessageFacts("m", 1234), 5.4),
    "Thought for 1234 tokens (5s)",
  );
  assert.equal(header(apiMessageFacts("m", undefined), 5), "Thought (5s)");
  assert.equal(header(apiMessageFacts("m", 7)), "Thought for 7 tokens");
  // A message's later entries follow its first at once: under a second
  // shows no duration.
  assert.equal(header(apiMessageFacts("m", 7), 0.4), "Thought for 7 tokens");
});

test("redacted thinking shows that its text is redacted", () => {
  const rendering = elementView.render(
    thinking("", apiMessageFacts("m", 10)),
    "collapsed",
    CONTEXT,
  );
  assert.equal(renderingHeader(rendering), "Thought for 10 tokens");
  assert.deepEqual(
    renderingBody(rendering).map((block) => block.text),
    ["(text redacted)"],
  );
});

test("a run sums each message's thinking tokens once", () => {
  const clauses = [
    thinking("a", apiMessageFacts("m1", 100)),
    thinking("b", apiMessageFacts("m1", 100)),
    thinking("c", apiMessageFacts("m2", 50)),
  ].map((element) => {
    const rendering = elementView.render(element, "coalesced", CONTEXT);
    assert.equal(rendering.level, "coalesced");
    return rendering.coalescedClause;
  });
  assert.equal(
    coalescedLine([clauses[0]!, ...clauses.slice(1)], PLAIN_STYLE),
    "Thought for 150 tokens",
  );
  const none = elementView.render(
    thinking("a", apiMessageFacts("m3", undefined)),
    "coalesced",
    CONTEXT,
  );
  assert.equal(
    none.level === "coalesced" &&
      coalescedLine([none.coalescedClause], PLAIN_STYLE),
    "Thought",
  );
});

test("an abnormal stop begins the header; text without a header gets the mark alone", () => {
  const text = {
    kind: "assistantText",
    text: "partial answer",
    apiMessageFacts: apiMessageFacts("m", undefined, "max_tokens"),
  } as const;
  assert.equal(
    renderingHeader(elementView.render(text, "collapsed", CONTEXT)),
    "[max_tokens]",
  );
  assert.equal(
    renderingHeader(elementView.render(text, "one-line", CONTEXT)),
    "[max_tokens] partial answer",
  );
  assert.equal(
    renderingHeader(
      elementView.render(
        thinking("x", apiMessageFacts("m", 3, "refusal")),
        "collapsed",
        CONTEXT,
      ),
    ),
    "[refusal] Thought for 3 tokens",
  );
  assert.equal(
    renderingHeader(
      elementView.render(
        { ...text, apiMessageFacts: apiMessageFacts("m", undefined) },
        "collapsed",
        CONTEXT,
      ),
    ),
    undefined,
  );
});

test("a tool's hook contexts follow its body; allow feedback declines coalesced and is never cut", () => {
  const feedback = {
    hookName: "PostToolUse:Read",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    content: [allowFeedbackContext("thanks")],
  };
  const other = { ...feedback, content: ["lint: ok"] };
  const read = {
    kind: "tool",
    toolCallId: "t1",
    apiMessageFacts: undefined,
    call: { name: "Read", input: { file_path: "/a.ts" } },
    cwd: undefined,
    result: {
      toolUseId: "t1",
      content: "x",
      isError: false,
      toolUseResult: undefined,
    },
    hookContexts: [feedback, other],
  } as const;
  const rendering = elementView.render(read, "coalesced", CONTEXT);
  assert.equal(rendering.level, "collapsed");
  assert.deepEqual(
    renderingBody(rendering)
      .filter((block) => block.kind === "hookContext")
      .map((block) => [block.text, block.isConversation]),
    [
      ["thanks", true],
      ["PostToolUse:Read: lint: ok", undefined],
    ],
  );
  assert.equal(
    elementView.render({ ...read, hookContexts: [other] }, "coalesced", CONTEXT)
      .level,
    "coalesced",
  );
});

test("a result apart from its call: a result summary header over its result blocks", () => {
  const rendering = elementView.render(
    {
      kind: "toolResult",
      call: { name: "Bash", input: { command: "ls" } },
      cwd: undefined,
      result: {
        toolUseId: "t1",
        content: "a\nb",
        isError: false,
        toolUseResult: undefined,
      },
    },
    "collapsed",
    CONTEXT,
  );
  assert.deepEqual(renderingHeader(rendering), { arg: "2 lines, 3 bytes" });
  const body = renderingBody(rendering);
  assert.ok(body.length > 0);
  assert.ok(body.every((block) => block.kind === "result"));
});

test("a standalone error result declining coalesced shows the result row, not the call", () => {
  const rendering = elementView.render(
    {
      kind: "toolResult",
      call: { name: "Bash", input: { command: "false", description: "fail" } },
      cwd: undefined,
      result: {
        toolUseId: "t1",
        content: "boom",
        isError: true,
        toolUseResult: undefined,
      },
    },
    "coalesced",
    CONTEXT,
  );
  assert.equal(rendering.level, "collapsed");
  assert.deepEqual(renderingHeader(rendering), { outcome: "error: boom" });
  assert.ok(renderingBody(rendering).every((block) => block.kind === "result"));
});

test("a tool's header carries its message's stop mark, printed first and never cut", () => {
  const rendering = elementView.render(
    {
      kind: "tool",
      toolCallId: "t1",
      apiMessageFacts: apiMessageFacts("m", undefined, "max_tokens"),
      call: { name: "Bash", input: { command: "ls -la /some/long/path" } },
      cwd: undefined,
      hookContexts: [],
    },
    "one-line",
    CONTEXT,
  );
  const header = renderingHeader(rendering);
  assert.equal(header?.stopMark, "[max_tokens]");
  const line = oneLineHeader("Bash", header ?? {}, false, 24);
  assert.ok(line.startsWith("[max_tokens] [Bash"), line);
  assert.ok(line.length <= 24, line);
});

test("compaction: tokens and trigger where known", () => {
  const header = (
    trigger: string | undefined,
    preTokens: unknown,
    postTokens: unknown,
  ): string | undefined => {
    const boundary: CompactBoundaryElement = {
      kind: "compactBoundary",
      trigger,
      preTokens,
      postTokens,
    };
    return renderingHeader(elementView.render(boundary, "collapsed", CONTEXT));
  };
  assert.equal(
    header("auto", 123_456, 9_876),
    "context compacted (123k → 9.9k tokens, auto)",
  );
  assert.equal(
    header(undefined, 1_500, undefined),
    "context compacted (1.5k tokens)",
  );
  assert.equal(header("manual", undefined, 5), "context compacted (manual)");
  assert.equal(header(undefined, "x", undefined), "context compacted");
});

test("a control is its header", () => {
  assert.equal(
    renderingHeader(
      elementView.render(
        {
          kind: "control",
          control: { kind: "model_changed", from: "a", to: "b" },
        },
        "collapsed",
        CONTEXT,
      ),
    ),
    "[model: a -> b]",
  );
});

test("an entry with only a summary is its header at every level; coalesced declines to one-line", () => {
  const other = { kind: "other", summary: "system: hook ran" } as const;
  assert.deepEqual(elementView.render(other, "coalesced", CONTEXT), {
    level: "one-line",
    header: "system: hook ran",
    nextLevelShowsMore: false,
  });
  assert.deepEqual(elementView.render(other, "expanded", CONTEXT), {
    level: "expanded",
    header: "system: hook ran",
    body: [],
  });
});
