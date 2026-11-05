import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type {
  ApiMessageFacts,
  CompactBoundaryElement,
  HookOutputElement,
  ThinkingElement,
} from "../element/index.ts";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type {
  HookOutput,
  HookOutputDetail,
} from "../../core/session/hook-output.ts";
import { ANSI_STYLE, PLAIN_STYLE } from "../style/index.ts";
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

test("a tool's hook outputs follow its body; allow feedback declines coalesced and is never cut", () => {
  const feedback: HookOutput = {
    hookName: "PostToolUse:Read",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    detail: { kind: "context", content: [allowFeedbackContext("thanks")] },
  };
  const other: HookOutput = {
    ...feedback,
    detail: { kind: "context", content: ["lint: ok"] },
  };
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
    hookOutputs: [feedback, other],
  } as const;
  const rendering = elementView.render(read, "coalesced", CONTEXT);
  assert.equal(rendering.level, "collapsed");
  assert.deepEqual(
    renderingBody(rendering)
      .filter((block) => block.kind === "hookOutput")
      .map((block) => [block.text, block.isConversation]),
    [
      ["thanks", true],
      ["PostToolUse:Read: lint: ok", undefined],
    ],
  );
  assert.equal(
    elementView.render({ ...read, hookOutputs: [other] }, "coalesced", CONTEXT)
      .level,
    "coalesced",
  );
});

const stopError: HookOutputElement = {
  kind: "hookOutput",
  hookOutput: {
    hookName: "Stop",
    hookEvent: "Stop",
    toolUseId: "u1",
    detail: {
      kind: "error",
      stdout: "",
      stderr: "first problem\nsecond problem\n",
      exitCode: 1,
      command: "lint.sh",
      durationMs: 3,
    },
  },
  call: undefined,
  wireTexts: undefined,
};

test("a hook output's one-line cuts its unstyled text; its block styles each stderr line", () => {
  const ansi: PresentationContext = { style: ANSI_STYLE, maxChars: 12 };
  const oneLine = elementView.render(stopError, "one-line", ansi);
  assert.equal(renderingHeader(oneLine), "Stop error (e");
  assert.equal(
    oneLine.level === "one-line" && oneLine.nextLevelShowsMore,
    true,
  );
  const collapsed = elementView.render(stopError, "collapsed", ansi);
  assert.equal(renderingHeader(collapsed), undefined);
  assert.deepEqual(
    renderingBody(collapsed).map((block) => block.text.split("\n")),
    [
      [
        `Stop error (exit 1): ${ANSI_STYLE.error("first problem")}`,
        ANSI_STYLE.error("second problem"),
      ],
    ],
  );
});

test("a collapsed hook output shows five lines then counts the rest; expanded shows all", () => {
  const sevenLines = Array.from({ length: 7 }, (_, index) => `line ${index}`);
  const longMessage: HookOutputElement = {
    ...stopError,
    hookOutput: {
      ...stopError.hookOutput,
      detail: { kind: "message", content: sevenLines.join("\n") },
    },
  };
  const collapsed = elementView.render(longMessage, "collapsed", CONTEXT);
  assert.deepEqual(
    renderingBody(collapsed).map((block) => block.text.split("\n")),
    [["Stop: line 0", ...sevenLines.slice(1, 5), "… +2 lines"]],
  );
  assert.equal(
    collapsed.level === "collapsed" && collapsed.nextLevelShowsMore,
    true,
  );
  assert.equal(
    renderingBody(
      elementView.render(longMessage, "expanded", CONTEXT),
    )[0]?.text.split("\n").length,
    7,
  );
});

test("a hook message's block carries its label; coalesced, a clause by event and output", () => {
  const message: HookOutputElement = {
    ...stopError,
    hookOutput: {
      ...stopError.hookOutput,
      detail: { kind: "message", content: "remember tests" },
    },
  };
  assert.deepEqual(
    renderingBody(elementView.render(message, "expanded", CONTEXT)).map(
      (block) => block.text,
    ),
    ["Stop: remember tests"],
  );
  const coalesced = elementView.render(message, "coalesced", CONTEXT);
  assert.equal(
    coalesced.level === "coalesced" &&
      coalesced.coalescedClause.phrase(2, PLAIN_STYLE),
    "2×Stop message",
  );
});

test("a hook output's one-line: each output under its hook name, allow feedback as typed", () => {
  const withOutput = (output: HookOutputDetail): HookOutputElement => ({
    ...stopError,
    hookOutput: {
      ...stopError.hookOutput,
      hookName: "PostToolUse:Bash",
      detail: output,
    },
  });
  const oneLine = (output: HookOutputDetail): string | undefined =>
    renderingHeader(
      elementView.render(withOutput(output), "one-line", CONTEXT),
    );
  assert.equal(
    oneLine({
      kind: "stdout",
      content: "",
      stdout: "formatted\nmore",
      stderr: "",
      exitCode: 0,
      command: "fmt.sh",
      durationMs: 1,
    }),
    "PostToolUse:Bash: formatted more",
  );
  assert.equal(
    oneLine({ kind: "context", content: ["lint passed"] }),
    "PostToolUse:Bash: lint passed",
  );
  assert.equal(
    oneLine({
      kind: "context",
      content: [allowFeedbackContext('"anvil" is the secret word.')],
    }),
    '"anvil" is the secret word.',
  );
  const error = (stderr: string, stdout: string): HookOutputDetail => ({
    kind: "error",
    stdout,
    stderr,
    exitCode: 1,
    command: "lint.sh",
    durationMs: 3,
  });
  assert.equal(
    oneLine(error("bad", "partial")),
    "PostToolUse:Bash error (exit 1): bad partial",
  );
  assert.equal(oneLine(error("", "")), "PostToolUse:Bash error (exit 1):");
  assert.equal(
    oneLine({ kind: "blocked", blockingError: "no rm", command: "guard.sh" }),
    "PostToolUse:Bash blocked: no rm",
  );
  assert.equal(
    oneLine({ kind: "stopped", message: "done for now" }),
    "PostToolUse:Bash stopped: done for now",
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
      hookOutputs: [],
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

test("a malformed hook output's header begins with a warning naming what it lacks", () => {
  const rendering = elementView.render(
    {
      kind: "attachment",
      type: "hook_system_message",
      payload: { type: "hook_system_message", content: 3 },
      wireTexts: undefined,
      malformedHookOutput: {
        type: "hook_system_message",
        reason: "content: string",
      },
    },
    "one-line",
    CONTEXT,
  );
  assert.match(
    renderingHeader(rendering) ?? "",
    /^\[malformed hook_system_message, expected content: string\]/,
  );
});
