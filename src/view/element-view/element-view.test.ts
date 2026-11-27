import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type {
  ApiMessageFacts,
  CompactBoundaryElement,
  Element,
  HookOutputElement,
  ThinkingElement,
} from "../element/index.ts";
import { toolElementWithoutApiMessage } from "../element/index.ts";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type {
  HookOutput,
  HookOutputDetail,
} from "../../core/session/hook-output.ts";
import { ANSI_STYLE, PLAIN_STYLE } from "../style/index.ts";
import { coalescedLine } from "./coalesced-line.ts";
import { elementView } from "./element-view.ts";
import type { ElementKind } from "./element-kind.ts";
import type { ExpansionLevel, LinesLevel } from "./expansion-level.ts";
import { showAtLevel, shownTool } from "./show-at-level.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { PresentationContext } from "./presentation-context.ts";
import { markContinuedThinking } from "./continued-thinking.ts";

const CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};
/** The context with an expand hint: it shows where the next level shows
 *  more. */
const HINTED: PresentationContext = { ...CONTEXT, expandHint: "[more]" };

/** The element's clause; fails the test where it has none. */
function clauseOf(element: Element): CoalescedClause {
  const clause = elementView.clause(element);
  assert.ok(clause !== undefined);
  return clause;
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
  thinkingTime: { kind: "thought", seconds: thinkingSeconds },
  apiMessageFacts: message,
});

test("thinking's summary line gives the message's tokens and the block's whole seconds, each where known", () => {
  const summary = (
    message: ApiMessageFacts,
    thinkingSeconds?: number,
  ): string | undefined =>
    renderAt(
      thinking("hmm", message, thinkingSeconds),
      "collapsed",
      CONTEXT,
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
    renderAt(thinking(text, message, thinkingSeconds), "one-line", {
      ...CONTEXT,
      width: 30,
    })[0];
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

test("redacted thinking shows that its text is redacted, on one line at every lines level", () => {
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(
      renderAt(thinking("", apiMessageFacts("m", 10)), level, CONTEXT),
      ["Thought for 10 tokens (text redacted)"],
    );
  }
});

test("still-thinking (a stream's block): Thinking in a run, a Thinking… header without a count above it, never redacted", () => {
  const stillThinking = (text: string): ThinkingElement => ({
    kind: "thinking",
    text,
    thinkingTime: { kind: "still-thinking" },
    apiMessageFacts: apiMessageFacts("m", 10),
  });
  const clause = clauseOf(stillThinking("hmm"));
  assert.equal(clause.pending, true);
  assert.equal(coalescedLine([clause], PLAIN_STYLE), "Thinking");
  assert.deepEqual(renderAt(stillThinking("hmm"), "collapsed", CONTEXT), [
    "Thinking…",
    "hmm",
  ]);
  assert.deepEqual(renderAt(stillThinking("hmm"), "one-line", CONTEXT), [
    "(Thinking…) hmm",
  ]);
  assert.deepEqual(renderAt(stillThinking(""), "collapsed", CONTEXT), [
    "Thinking…",
  ]);
  assert.deepEqual(renderAt(stillThinking(""), "one-line", CONTEXT), [
    "(Thinking…)",
  ]);
});

test("a continued thinking block shows its text without a summary line", () => {
  const continued = (text: string): ThinkingElement => ({
    ...thinking(text, apiMessageFacts("m", 10), 4),
    thinkingTime: { kind: "thought-continued" },
  });
  assert.deepEqual(renderAt(continued("more"), "collapsed", CONTEXT), ["more"]);
  assert.deepEqual(renderAt(continued("more"), "one-line", CONTEXT), [
    "(Thought) more",
  ]);
  assert.deepEqual(renderAt(continued(" "), "collapsed", CONTEXT), [
    "(text redacted)",
  ]);
  assert.deepEqual(renderAt(continued(" "), "one-line", CONTEXT), [
    "Thought (text redacted)",
  ]);
});

test("whitespace-only thinking is redacted", () => {
  assert.deepEqual(
    renderAt(thinking(" \n", apiMessageFacts("m", 10)), "collapsed", CONTEXT),
    ["Thought for 10 tokens (text redacted)"],
  );
});

test("a run sums each message's thinking tokens once, its count placed on the message's first thinking", () => {
  let lastThoughtMessageId: string | undefined;
  const clauses = [
    thinking("a", apiMessageFacts("m1", 100)),
    thinking("b", apiMessageFacts("m1", 100)),
    thinking("c", apiMessageFacts("m2", 50)),
  ].map((element) => {
    const marked = markContinuedThinking(element, lastThoughtMessageId);
    lastThoughtMessageId = marked.lastThoughtMessageId;
    return clauseOf(marked.element);
  });
  assert.equal(
    coalescedLine([clauses[0]!, ...clauses.slice(1)], PLAIN_STYLE),
    "Thought for 150 tokens",
  );
  assert.equal(
    coalescedLine(
      [clauseOf(thinking("a", apiMessageFacts("m3", undefined)))],
      PLAIN_STYLE,
    ),
    "Thought",
  );
});

test("an abnormal stop begins the first line; text without a summary line gets the mark alone", () => {
  const text = {
    kind: "assistantText",
    text: "partial answer",
    apiMessageFacts: apiMessageFacts("m", undefined, "max_tokens"),
  } as const;
  assert.deepEqual(renderAt(text, "collapsed", CONTEXT), [
    "[max_tokens]",
    "partial answer",
  ]);
  assert.deepEqual(renderAt(text, "one-line", CONTEXT), [
    "[max_tokens] partial answer",
  ]);
  // Above one-line the mark has its own line: the text keeps the width.
  assert.deepEqual(renderAt(text, "collapsed", { ...CONTEXT, width: 14 }), [
    "[max_tokens]",
    "partial answer",
  ]);
  assert.equal(
    renderAt(
      thinking("x", apiMessageFacts("m", 3, "refusal")),
      "collapsed",
      CONTEXT,
    )[0],
    "[refusal] Thought for 3 tokens",
  );
  assert.deepEqual(
    renderAt(
      { ...text, apiMessageFacts: apiMessageFacts("m", undefined) },
      "collapsed",
      CONTEXT,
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
  assert.deepEqual(renderAt(read, "expanded", CONTEXT), [
    "Read(/a.ts)",
    "⤷  Read 2 lines",
    "   1   one",
    "   2   two",
  ]);
});

test("a tool's hook outputs follow its result; allow feedback is never cut", () => {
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
  assert.deepEqual(renderAt(read, "collapsed", { ...CONTEXT, width: 20 }), [
    "Read(/a.ts)",
    "⤷  x",
    "⤷  thanks for all",
    "   the help with",
    "   this one",
    "⤷  PostToolUse:Read:",
    "   lint: ok",
  ]);
});

test("a tool result's and a hook output's own styling shows under ANSI_STYLE only", () => {
  const green = "\u001b[32mok\u001b[39m";
  const lint: HookOutput = {
    hookName: "PostToolUse:Bash",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    detail: { kind: "message", content: `lint ${green}` },
  };
  const bash = {
    kind: "tool",
    toolCallId: "t1",
    apiMessageFacts: undefined,
    call: { name: "Bash", input: { command: "make" } },
    cwd: undefined,
    result: {
      toolUseId: "t1",
      content: [{ type: "text", text: `build ${green}` }],
      isError: false,
      toolUseResult: undefined,
    },
    hookOutputs: [lint],
  } as const;
  for (const level of ["collapsed", "expanded"] as const) {
    const plain = renderAt(bash, level, CONTEXT);
    assert.ok(
      plain.every((line) => !line.includes("\u001b")),
      `${level}: ${JSON.stringify(plain)}`,
    );
    assert.ok(
      plain.some((line) => line.includes("build ok")),
      level,
    );
    assert.ok(
      plain.some((line) => line.includes("lint ok")),
      level,
    );
    const ansi = renderAt(bash, level, { ...CONTEXT, style: ANSI_STYLE });
    assert.ok(
      ansi.some((line) => line.includes(`build ${green}`)),
      level,
    );
    assert.ok(
      ansi.some((line) => line.includes(`lint ${green}`)),
      level,
    );
  }
});

test("a tool's hook outputs render at their shown levels, under a one-line call too", () => {
  const lint: HookOutput = {
    hookName: "PostToolUse:Read",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    detail: { kind: "context", content: ["lint: ok\nno warnings"] },
  };
  const read = {
    kind: "tool",
    toolCallId: "t1",
    apiMessageFacts: undefined,
    call: { name: "Read", input: { file_path: "/a.ts" } },
    cwd: undefined,
    hookOutputs: [lint],
  } as const;
  const contextOneLine = (elementKind: ElementKind): ExpansionLevel =>
    elementKind.kind === "hook" ? "one-line" : "collapsed";
  assert.deepEqual(
    elementView.render(shownTool(read, "collapsed", contextOneLine), CONTEXT),
    ["Read(/a.ts)", "⤷  PostToolUse:Read: lint: ok no warnings"],
  );
  assert.deepEqual(
    elementView.render(shownTool(read, "one-line", contextOneLine), CONTEXT),
    ["Read(/a.ts)", "⤷  PostToolUse:Read: lint: ok no warnings"],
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
  assert.deepEqual(renderAt(stopError, "one-line", { ...CONTEXT, width: 12 }), [
    "Stop error …",
  ]);
  const ansi: PresentationContext = { ...HINTED, style: ANSI_STYLE };
  // Cut: the next level shows more.
  assert.match(
    renderAt(stopError, "one-line", { ...ansi, width: 12 })[0] ?? "",
    /\[more\]$/,
  );
  assert.deepEqual(renderAt(stopError, "collapsed", ansi), [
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
  assert.deepEqual(renderAt(longMessage, "collapsed", HINTED), [
    "Stop: line 0",
    ...sevenLines.slice(1, 5),
    "… +2 lines [more]",
  ]);
  assert.equal(renderAt(longMessage, "expanded", CONTEXT).length, 7);
});

test("a hook message's line carries its label; coalesced, a clause by event and output", () => {
  const message: HookOutputElement = {
    ...stopError,
    hookOutput: {
      ...stopError.hookOutput,
      detail: { kind: "message", content: "remember tests" },
    },
  };
  assert.deepEqual(renderAt(message, "expanded", CONTEXT), [
    "Stop: remember tests",
  ]);
  assert.equal(clauseOf(message).phrase(2, PLAIN_STYLE), "2×Stop message");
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
    renderAt(withOutput(output), "one-line", CONTEXT)[0];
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
  assert.deepEqual(renderAt(result, "collapsed", CONTEXT), ["2 lines"]);
  assert.deepEqual(renderAt(result, "expanded", CONTEXT), ["a", "b"]);
});

test("a tool's call line carries its message's stop mark, printed first and never cut", () => {
  const lines = renderAt(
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
  assert.deepEqual(lines, ["[max_tokens] Bash(ls -…)"]);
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
    return renderAt(boundary, "collapsed", CONTEXT)[0];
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
    renderAt(
      {
        kind: "control",
        control: { kind: "model_changed", from: "a", to: "b" },
      },
      "collapsed",
      CONTEXT,
    ),
    ["[model: a -> b]"],
  );
});

test("an entry with only a summary is its one line at every level", () => {
  const other = { kind: "other", summary: "system: hook ran" } as const;
  for (const level of ["one-line", "collapsed", "expanded"] as const) {
    assert.deepEqual(renderAt(other, level, HINTED), ["system: hook ran"]);
  }
});

test("a malformed hook output's first line begins with a warning naming what it lacks", () => {
  const lines = renderAt(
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
    lines[0] ?? "",
    /^\[malformed hook_system_message, expected content: string\]/,
  );
});

test("a sink that draws more below a call puts the expand hint on its last line, below expanded", () => {
  const call = toolElementWithoutApiMessage(
    "t",
    { name: "Bash", input: { command: "ls" } },
    "/",
  );
  const sinkShowsMoreBelow: PresentationContext = {
    ...HINTED,
    sinkShowsMoreBelow: true,
  };
  for (const level of ["one-line", "collapsed"] as const) {
    assert.doesNotMatch(renderAt(call, level, HINTED).join("\n"), /\[more\]/);
    assert.match(
      renderAt(call, level, sinkShowsMoreBelow).at(-1) ?? "",
      /\[more\]$/,
    );
  }
  assert.doesNotMatch(
    renderAt(call, "expanded", sinkShowsMoreBelow).join("\n"),
    /\[more\]/,
  );
});

test("one-line assistant text is cut to the width with an ellipsis", () => {
  assert.deepEqual(
    renderAt(
      {
        kind: "assistantText",
        text: "x".repeat(150),
        apiMessageFacts: apiMessageFacts("m", undefined),
      },
      "one-line",
      CONTEXT,
    ),
    [`${"x".repeat(CONTEXT.width - 1)}…`],
  );
});

/** The element's lines at `level`, each attached hook output at its
 *  call's level (no policy hides or lowers one). */
function renderAt(
  element: Element,
  level: LinesLevel,
  presentationContext: PresentationContext,
): readonly string[] {
  return elementView.render(
    element.kind === "tool"
      ? shownTool(element, level, () => "expanded")
      : showAtLevel(element, level),
    presentationContext,
  );
}

test("a boundary and an interrupt marker render dim under a styled sink", () => {
  const ansi: PresentationContext = { ...CONTEXT, style: ANSI_STYLE };
  const boundary: CompactBoundaryElement = {
    kind: "compactBoundary",
    trigger: "auto",
    preTokens: 2000,
    postTokens: undefined,
  };
  const marker: Element = {
    kind: "interruptMarker",
    text: "[Request interrupted by user]",
  };
  for (const element of [boundary, marker]) {
    const plain = renderAt(element, "collapsed", CONTEXT);
    assert.deepEqual(renderAt(element, "collapsed", ansi), [
      ANSI_STYLE.dim(plain[0] ?? ""),
    ]);
  }
});

test("a compact summary renders as markdown: one-line its text, expanded every line", () => {
  const summary: Element = {
    kind: "compactSummary",
    text: "# Summary\nWe set up the build.",
  };
  assert.deepEqual(renderAt(summary, "one-line", CONTEXT), [
    "# Summary We set up the build.",
  ]);
  assert.ok(renderAt(summary, "expanded", CONTEXT).length >= 2);
});
