import assert from "node:assert/strict";
import { test } from "node:test";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type { HookAdditionalContext } from "../../core/session/file.ts";
import type {
  ApiMessageFacts,
  Element,
  ToolElement,
} from "../element/index.ts";
import type { ElementKind } from "./element-kind.ts";
import { elementLevel } from "./element-level.ts";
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

const hookContext = (text: string): HookAdditionalContext => ({
  hookName: "PostToolUse:Read",
  hookEvent: "PostToolUse",
  toolUseId: "t1",
  content: [text],
});

const read = (overrides: Partial<ToolElement> = {}): ToolElement => ({
  kind: "tool",
  toolCallId: "t1",
  apiMessageFacts: message("tool_use"),
  call: { name: "Read", input: {} },
  cwd: undefined,
  hookContexts: [],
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

test("a call, its result and a linked hook context take the call's tool kind", () => {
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
    {
      kind: "hookAdditionalContext",
      hookAdditionalContext: hookContext("note"),
      call,
    },
    {
      kind: "hookAdditionalContext",
      hookAdditionalContext: hookContext("note"),
      call: undefined,
    },
    { kind: "interruptMarker", text: "[Request interrupted by user]" },
  ];
  for (const element of elements) {
    elementLevel(element, levelOf);
  }
  assert.deepEqual(asked, [
    { kind: "tool", name: "Read" },
    { kind: "tool", name: "Read" },
    { kind: "tool", name: "Read" },
    { kind: "attachment", type: "hook_additional_context" },
    { kind: "interrupt" },
  ]);
});

test("allow feedback raises its call and its context to at least collapsed; hidden stays hidden", () => {
  const feedback = hookContext(allowFeedbackContext("looks good"));
  const withFeedback = read({ hookContexts: [feedback] });
  const contextElement: Element = {
    kind: "hookAdditionalContext",
    hookAdditionalContext: feedback,
    call: undefined,
  };
  for (const element of [withFeedback, contextElement]) {
    assert.equal(
      elementLevel(element, constant("coalesced").levelOf),
      "collapsed",
    );
    assert.equal(
      elementLevel(element, constant("one-line").levelOf),
      "collapsed",
    );
    assert.equal(
      elementLevel(element, constant("expanded").levelOf),
      "expanded",
    );
    assert.equal(elementLevel(element, constant("hidden").levelOf), "hidden");
  }
});

test("another hook's context does not raise", () => {
  const other = hookContext("IDE diagnostics: none");
  assert.equal(
    elementLevel(
      read({ hookContexts: [other] }),
      constant("coalesced").levelOf,
    ),
    "coalesced",
  );
  assert.equal(
    elementLevel(
      {
        kind: "hookAdditionalContext",
        hookAdditionalContext: other,
        call: undefined,
      },
      constant("one-line").levelOf,
    ),
    "one-line",
  );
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
