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
import { elementView } from "./element-view.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "./element-rendering.ts";

const CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};
/** The context with an expand hint: it shows where the next level shows
 *  more. */
const HINTED: PresentationContext = { ...CONTEXT, expandHint: "[more]" };

/** A rendering's lines; none at coalesced. */
function linesOf(rendering: ElementRendering): readonly string[] {
  return rendering.level === "coalesced" ? [] : rendering.lines;
}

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

test("thinking's summary line gives the message's tokens and the block's whole seconds, each where known", () => {
  const summary = (
    message: ApiMessageFacts,
    thinkingSeconds?: number,
  ): string | undefined =>
    linesOf(
      elementView.render(
        thinking("hmm", message, thinkingSeconds),
        "collapsed",
        CONTEXT,
      ),
    )[0];
  assert.equal(
    summary(apiMessageFacts("m", 1234), 5.4),
    "Thought for 1234 tokens (5s)",
  );
  assert.equal(summary(apiMessageFacts("m", undefined), 5), "Thought (5s)");
  assert.equal(summary(apiMessageFacts("m", 7)), "Thought for 7 tokens");
  // A message's later entries follow its first at once: under a second
  // shows no duration.
  assert.equal(summary(apiMessageFacts("m", 7), 0.4), "Thought for 7 tokens");
});

test("one-line thinking is its summary in parentheses, then its text on one line", () => {
  const oneLine = (
    text: string,
    message: ApiMessageFacts,
    thinkingSeconds?: number,
  ): string | undefined =>
    linesOf(
      elementView.render(thinking(text, message, thinkingSeconds), "one-line", {
        ...CONTEXT,
        width: 30,
      }),
    )[0];
  assert.equal(
    oneLine("hmm\nlet me see", apiMessageFacts("m", 12), 5),
    "(Thought for 12 tokens) hmm l…",
  );
  assert.equal(
    oneLine("hmm", apiMessageFacts("m", undefined), 5),
    "(Thought for 5s) hmm",
  );
  assert.equal(
    oneLine("hmm", apiMessageFacts("m", undefined)),
    "(Thought) hmm",
  );
});

test("redacted thinking shows that its text is redacted, on one line at every level but coalesced", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    const rendering = elementView.render(
      thinking("", apiMessageFacts("m", 10)),
      level,
      CONTEXT,
    );
    assert.equal(rendering.level, level);
    assert.deepEqual(linesOf(rendering), [
      "Thought for 10 tokens (text redacted)",
    ]);
  }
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

test("an abnormal stop begins the first line; text without a summary line gets the mark alone", () => {
  const text = {
    kind: "assistantText",
    text: "partial answer",
    apiMessageFacts: apiMessageFacts("m", undefined, "max_tokens"),
  } as const;
  assert.deepEqual(linesOf(elementView.render(text, "collapsed", CONTEXT)), [
    "[max_tokens]",
    "partial answer",
  ]);
  assert.deepEqual(linesOf(elementView.render(text, "one-line", CONTEXT)), [
    "[max_tokens] partial answer",
  ]);
  // Above one-line the mark has its own line: the text keeps the width.
  assert.deepEqual(
    linesOf(elementView.render(text, "collapsed", { ...CONTEXT, width: 14 })),
    ["[max_tokens]", "partial answer"],
  );
  assert.equal(
    linesOf(
      elementView.render(
        thinking("x", apiMessageFacts("m", 3, "refusal")),
        "collapsed",
        CONTEXT,
      ),
    )[0],
    "[refusal] Thought for 3 tokens",
  );
  assert.deepEqual(
    linesOf(
      elementView.render(
        { ...text, apiMessageFacts: apiMessageFacts("m", undefined) },
        "collapsed",
        CONTEXT,
      ),
    ),
    ["partial answer"],
  );
});

test("a result takes one ⤷: its later paragraphs hang beneath the first", () => {
  const read = {
    kind: "tool",
    toolCallId: "t1",
    apiMessageFacts: undefined,
    call: { name: "Read", input: { file_path: "/a.ts" } },
    cwd: undefined,
    result: {
      toolUseId: "t1",
      content: "1\tone\n2\ttwo",
      isError: false,
      toolUseResult: {
        type: "text",
        file: {
          filePath: "/a.ts",
          content: "one\ntwo",
          numLines: 2,
          startLine: 1,
          totalLines: 2,
        },
      },
    },
    hookOutputs: [],
  } as const;
  assert.deepEqual(linesOf(elementView.render(read, "expanded", CONTEXT)), [
    "Read(/a.ts)",
    "⤷  Read 2 lines",
    "   1   one",
    "   2   two",
  ]);
});

test("a tool's hook outputs follow its result; allow feedback declines coalesced and one-line and is never cut", () => {
  const feedback: HookOutput = {
    hookName: "PostToolUse:Read",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    detail: {
      kind: "context",
      content: [allowFeedbackContext("thanks for all the help with this one")],
    },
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
  assert.deepEqual(
    elementView.render(read, "coalesced", { ...CONTEXT, width: 20 }),
    {
      level: "collapsed",
      lines: [
        "Read(/a.ts)",
        "⤷  x",
        "⤷  thanks for all",
        "   the help with",
        "   this one",
        "⤷  PostToolUse:Read:",
        "   lint: ok",
      ],
    },
  );
  assert.deepEqual(
    elementView.render(read, "one-line", { ...CONTEXT, width: 20 }),
    elementView.render(read, "collapsed", { ...CONTEXT, width: 20 }),
  );
  assert.equal(
    elementView.render({ ...read, hookOutputs: [other] }, "coalesced", CONTEXT)
      .level,
    "coalesced",
  );
  assert.equal(
    elementView.render({ ...read, hookOutputs: [other] }, "one-line", CONTEXT)
      .level,
    "one-line",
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

test("a hook output's one-line cuts its unstyled text; its lines style each stderr line", () => {
  assert.deepEqual(
    linesOf(
      elementView.render(stopError, "one-line", { ...CONTEXT, width: 12 }),
    ),
    ["Stop error …"],
  );
  const ansi: PresentationContext = { ...HINTED, style: ANSI_STYLE };
  // Cut: the next level shows more.
  assert.match(
    linesOf(
      elementView.render(stopError, "one-line", { ...ansi, width: 12 }),
    )[0] ?? "",
    /\[more\]$/,
  );
  assert.deepEqual(linesOf(elementView.render(stopError, "collapsed", ansi)), [
    ANSI_STYLE.grey(
      `Stop error (exit 1): ${ANSI_STYLE.error("first problem")}`,
    ),
    ANSI_STYLE.grey(ANSI_STYLE.error("second problem")),
  ]);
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
  assert.deepEqual(
    linesOf(elementView.render(longMessage, "collapsed", HINTED)),
    ["Stop: line 0", ...sevenLines.slice(1, 5), "… +2 lines [more]"],
  );
  assert.equal(
    linesOf(elementView.render(longMessage, "expanded", CONTEXT)).length,
    7,
  );
});

test("a hook message's line carries its label; coalesced, a clause by event and output", () => {
  const message: HookOutputElement = {
    ...stopError,
    hookOutput: {
      ...stopError.hookOutput,
      detail: { kind: "message", content: "remember tests" },
    },
  };
  assert.deepEqual(linesOf(elementView.render(message, "expanded", CONTEXT)), [
    "Stop: remember tests",
  ]);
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
    linesOf(elementView.render(withOutput(output), "one-line", CONTEXT))[0];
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

test("a result apart from its call: its paragraphs, without the call", () => {
  const result = {
    kind: "toolResult",
    call: { name: "Bash", input: { command: "ls" } },
    cwd: undefined,
    result: {
      toolUseId: "t1",
      content: "a\nb",
      isError: false,
      toolUseResult: undefined,
    },
  } as const;
  assert.deepEqual(elementView.render(result, "collapsed", CONTEXT), {
    level: "collapsed",
    lines: ["2 lines"],
  });
  assert.deepEqual(elementView.render(result, "expanded", CONTEXT), {
    level: "expanded",
    lines: ["a", "b"],
  });
});

test("a standalone error result declining coalesced shows the result, not the call", () => {
  const result = {
    kind: "toolResult",
    call: { name: "Bash", input: { command: "false", description: "fail" } },
    cwd: undefined,
    result: {
      toolUseId: "t1",
      content: "boom",
      isError: true,
      toolUseResult: undefined,
    },
  } as const;
  assert.deepEqual(
    elementView.render(result, "coalesced", CONTEXT),
    elementView.render(result, "collapsed", CONTEXT),
  );
});

test("a tool's call line carries its message's stop mark, printed first and never cut", () => {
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
    { ...CONTEXT, width: 24 },
  );
  assert.deepEqual(linesOf(rendering), ["[max_tokens] Bash(ls -…)"]);
});

test("compaction: tokens and trigger where known", () => {
  const line = (
    trigger: string | undefined,
    preTokens: number | undefined,
    postTokens: number | undefined,
  ): string | undefined => {
    const boundary: CompactBoundaryElement = {
      kind: "compactBoundary",
      trigger,
      preTokens,
      postTokens,
    };
    return linesOf(elementView.render(boundary, "collapsed", CONTEXT))[0];
  };
  assert.equal(
    line("auto", 123_456, 9_876),
    "context compacted (123k → 9.9k tokens, auto)",
  );
  assert.equal(
    line(undefined, 1_500, undefined),
    "context compacted (1.5k tokens)",
  );
  assert.equal(line("manual", undefined, 5), "context compacted (manual)");
  assert.equal(line(undefined, undefined, undefined), "context compacted");
});

test("a control is one line", () => {
  assert.deepEqual(
    linesOf(
      elementView.render(
        {
          kind: "control",
          control: { kind: "model_changed", from: "a", to: "b" },
        },
        "collapsed",
        CONTEXT,
      ),
    ),
    ["[model: a -> b]"],
  );
});

test("an entry with only a summary is its one line at every level; coalesced declines to one-line", () => {
  const other = { kind: "other", summary: "system: hook ran" } as const;
  assert.deepEqual(elementView.render(other, "coalesced", HINTED), {
    level: "one-line",
    lines: ["system: hook ran"],
  });
  assert.deepEqual(elementView.render(other, "expanded", HINTED), {
    level: "expanded",
    lines: ["system: hook ran"],
  });
});

test("a malformed hook output's first line begins with a warning naming what it lacks", () => {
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
    linesOf(rendering)[0] ?? "",
    /^\[malformed hook_system_message, expected content: string\]/,
  );
});
