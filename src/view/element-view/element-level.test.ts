import assert from "node:assert/strict";
import { test } from "node:test";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type { HookOutput } from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ApiMessageFacts,
  Element,
  ToolElement,
} from "../element/index.ts";
import type { ElementKind } from "./element-kind.ts";
import { attachedHookOutputLevel, elementLevel } from "./element-level.ts";
import type { ExpansionLevel } from "./expansion-level.ts";

const message = (stopReason: string | null): ApiMessageFacts => ({
  id: "msg_1",
  usage: {
    input_tokens: 1,
    output_tokens: 1,
    cache_creation_input_tokens: null,
    cache_read_input_tokens: null,
    server_tool_use: null,
    service_tier: null,
  } as ApiMessageFacts["usage"],
  stopReason,
});

const hookContext = (text: string): HookOutput => ({
  hookName: "PostToolUse:Read",
  hookEvent: "PostToolUse",
  toolUseId: "t1",
  detail: { kind: "context", content: [text] },
});

const hookElement = (
  hookOutput: HookOutput,
  call: ToolCall | undefined,
): Element => ({ kind: "hookOutput", hookOutput, call, wireTexts: undefined });

const read = (overrides: Partial<ToolElement> = {}): ToolElement => ({
  kind: "tool",
  toolCallId: "t1",
  apiMessageFacts: message("tool_use"),
  call: { name: "Read", input: {} },
  cwd: undefined,
  hookOutputs: [],
  ...overrides,
});

/** Every kind at `level`; records the kinds asked for. */
function constant(level: ExpansionLevel): {
  levelOf: (kind: ElementKind) => ExpansionLevel;
  asked: ElementKind[];
} {
  const asked: ElementKind[] = [];
  return {
    levelOf: (kind) => {
      asked.push(kind);
      return level;
    },
    asked,
  };
}

test("a call and its result take the call's tool kind; a hook output its hook kind, allow feedback its own", () => {
  const { levelOf, asked } = constant("one-line");
  const call = { name: "Read", input: {} };
  const elements: Element[] = [
    read(),
    {
      kind: "toolResult",
      call,
      cwd: undefined,
      result: {
        toolUseId: "t1",
        content: "",
        isError: false,
        toolUseResult: undefined,
      },
    },
    hookElement(hookContext("note"), undefined),
    hookElement(hookContext(allowFeedbackContext("ok")), undefined),
    { kind: "interruptMarker", text: "[Request interrupted by user]" },
  ];
  for (const element of elements) {
    elementLevel(element, levelOf);
  }
  assert.deepEqual(asked, [
    { kind: "tool", name: "Read" },
    { kind: "tool", name: "Read" },
    { kind: "hook", event: "PostToolUse", output: "context" },
    { kind: "allowFeedback" },
    { kind: "interrupt" },
  ]);
});

test("thinking whose text the API redacted (empty or whitespace) takes thinkingRedacted; readable thinking, thinking; still thinking, thinking", () => {
  const { levelOf, asked } = constant("one-line");
  for (const text of ["", " \n", "hmm"]) {
    elementLevel(
      {
        kind: "thinking",
        text,
        thinkingTime: { kind: "thought", seconds: undefined },
        apiMessageFacts: message("end_turn"),
      },
      levelOf,
    );
  }
  elementLevel(
    {
      kind: "thinking",
      text: "",
      thinkingTime: { kind: "still-thinking" },
      apiMessageFacts: message("end_turn"),
    },
    levelOf,
  );
  assert.deepEqual(asked, [
    { kind: "thinkingRedacted" },
    { kind: "thinkingRedacted" },
    { kind: "thinking" },
    { kind: "thinking" },
  ]);
});

test("a hook output of a hidden call is hidden; of a shown call, its own kind decides", () => {
  const levelOf = (elementKind: ElementKind): ExpansionLevel =>
    elementKind.kind === "tool" ? "hidden" : "expanded";
  const call = { name: "Read", input: {} };
  for (const hookOutput of [
    hookContext("note"),
    hookContext(allowFeedbackContext("ok")),
  ]) {
    assert.equal(
      elementLevel(hookElement(hookOutput, call), levelOf),
      "hidden",
    );
    assert.equal(
      elementLevel(hookElement(hookOutput, undefined), levelOf),
      "expanded",
    );
    const shownCallLevelOf = (elementKind: ElementKind): ExpansionLevel =>
      elementKind.kind === "tool" ? "collapsed" : "one-line";
    assert.equal(
      elementLevel(hookElement(hookOutput, call), shownCallLevelOf),
      "one-line",
    );
  }
});

test("allow feedback raises its call to at least collapsed; hidden stays hidden", () => {
  const withFeedback = read({
    hookOutputs: [hookContext(allowFeedbackContext("looks good"))],
  });
  assert.equal(
    elementLevel(withFeedback, constant("coalesced").levelOf),
    "collapsed",
  );
  assert.equal(
    elementLevel(withFeedback, constant("one-line").levelOf),
    "collapsed",
  );
  assert.equal(
    elementLevel(withFeedback, constant("expanded").levelOf),
    "expanded",
  );
  assert.equal(
    elementLevel(withFeedback, constant("hidden").levelOf),
    "hidden",
  );
});

test("another hook's context raises its call when its own level shows, not when hidden", () => {
  const withContext = read({
    hookOutputs: [hookContext("IDE diagnostics: none")],
  });
  assert.equal(
    elementLevel(withContext, constant("coalesced").levelOf),
    "collapsed",
  );
  const contextHidden = (elementKind: ElementKind): ExpansionLevel =>
    elementKind.kind === "hook" ? "hidden" : "coalesced";
  assert.equal(elementLevel(withContext, contextHidden), "coalesced");
});

test("an abnormal stop raises; end_turn, tool_use, pause_turn, compaction and null do not", () => {
  const text = (stopReason: string | null): Element => ({
    kind: "assistantText",
    text: "hi",
    apiMessageFacts: message(stopReason),
  });
  const coalesced = constant("coalesced").levelOf;
  assert.equal(elementLevel(text("max_tokens"), coalesced), "collapsed");
  assert.equal(elementLevel(text("refusal"), coalesced), "collapsed");
  assert.equal(
    elementLevel(read({ apiMessageFacts: message("max_tokens") }), coalesced),
    "collapsed",
  );
  for (const normal of [
    "end_turn",
    "tool_use",
    "pause_turn",
    "compaction",
    null,
  ]) {
    assert.equal(elementLevel(text(normal), coalesced), "coalesced");
  }
  assert.equal(
    elementLevel(read({ apiMessageFacts: undefined }), coalesced),
    "coalesced",
  );
  assert.equal(
    elementLevel(text("max_tokens"), constant("hidden").levelOf),
    "hidden",
  );
});

test("attachedHookOutputLevel: hidden with a hidden call, whatever its own level", () => {
  for (const hookOutput of [
    hookContext("lint passed"),
    hookContext(allowFeedbackContext("thanks")),
  ]) {
    assert.equal(
      attachedHookOutputLevel(
        hookOutput,
        "hidden",
        constant("expanded").levelOf,
      ),
      "hidden",
    );
  }
});

test("attachedHookOutputLevel: another output takes the lower of its own level and its call's", () => {
  const lint = hookContext("lint passed");
  assert.equal(
    attachedHookOutputLevel(lint, "one-line", constant("expanded").levelOf),
    "one-line",
  );
  assert.equal(
    attachedHookOutputLevel(lint, "expanded", constant("one-line").levelOf),
    "one-line",
  );
  assert.equal(
    attachedHookOutputLevel(lint, "collapsed", constant("hidden").levelOf),
    "hidden",
  );
});

test("attachedHookOutputLevel: allow feedback keeps its own level above its call's", () => {
  assert.equal(
    attachedHookOutputLevel(
      hookContext(allowFeedbackContext("thanks")),
      "one-line",
      constant("expanded").levelOf,
    ),
    "expanded",
  );
});
