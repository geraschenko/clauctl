import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  assistantElements,
  attachmentElement,
  userMessageElements,
} from "./element-builders.ts";

function betaMessage(
  content: readonly unknown[],
  stopReason: string | null,
): BetaMessage {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-4-8",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 2 },
  } as unknown as BetaMessage;
}

test("assistantElements: blocks in order with the message's facts; redacted thinking built", () => {
  const message = betaMessage(
    [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "redacted_thinking", data: "opaque" },
      { type: "text", text: "hello", citations: null },
      { type: "tool_use", id: "toolu_1", name: "Read", input: { a: 1 } },
      { type: "server_tool_use", id: "srv_1", name: "web_search", input: {} },
    ],
    "max_tokens",
  );
  const elements = assistantElements(message, {
    cwd: "/repo",
    thinkingSeconds: 3,
  });
  const apiMessageFacts = {
    id: "msg_1",
    usage: message.usage,
    stopReason: "max_tokens",
  };
  assert.deepEqual(elements, [
    { kind: "thinking", text: "", thinkingSeconds: 3, apiMessageFacts },
    { kind: "thinking", text: "", thinkingSeconds: 3, apiMessageFacts },
    { kind: "assistantText", text: "hello", apiMessageFacts },
    {
      kind: "tool",
      toolCallId: "toolu_1",
      apiMessageFacts,
      call: { name: "Read", input: { a: 1 } },
      cwd: "/repo",
      hookOutputs: [],
    },
  ]);
});

test("assistantElements: unknown seconds and a null stop reason stay absent and null", () => {
  const [element] = assistantElements(
    betaMessage(
      [{ type: "thinking", thinking: "hmm", signature: "sig" }],
      null,
    ),
    { cwd: undefined, thinkingSeconds: undefined },
  );
  assert.ok(element?.kind === "thinking");
  assert.equal(element.apiMessageFacts.stopReason, null);
  assert.ok(!("thinkingSeconds" in element));
});

function userEntry(content: unknown): SessionEntry {
  return { type: "user", message: { role: "user", content } };
}

test("userMessageElements: an interrupt marker alone", () => {
  assert.deepEqual(
    userMessageElements(
      userEntry([{ type: "text", text: "[Request interrupted by user]" }]),
      "injected",
    ),
    [{ kind: "interruptMarker", text: "[Request interrupted by user]" }],
  );
});

test("userMessageElements: otherwise its parts with the text kind", () => {
  assert.deepEqual(userMessageElements(userEntry("a question"), "prompt"), [
    {
      kind: "userTurnPart",
      part: { kind: "prompt", text: "a question" },
      textKind: "prompt",
    },
  ]);
});

test("userMessageElements: malformed content and tool-result carriers build nothing", () => {
  assert.deepEqual(userMessageElements(userEntry(42), "prompt"), []);
  assert.deepEqual(
    userMessageElements(
      userEntry([{ type: "tool_result", tool_use_id: "t", content: "ok" }]),
      "injected",
    ),
    [],
  );
});

test("attachmentElement: a hook output with the call it names; any other attachment as itself, a malformed one with why", () => {
  const call = { name: "Bash", input: { command: "ls" } };
  const callOf = (toolCallId: string) =>
    toolCallId === "t1" ? call : undefined;
  const hookAttachment = {
    kind: "attachment",
    type: "hook_system_message",
    payload: {
      type: "hook_system_message",
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseID: "t1",
      content: "listed",
    },
    wireTexts: undefined,
  } as const;
  assert.deepEqual(attachmentElement(hookAttachment, callOf), {
    kind: "hookOutput",
    hookOutput: {
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseId: "t1",
      detail: { kind: "message", content: "listed" },
    },
    call,
    wireTexts: undefined,
  });
  const malformed = {
    ...hookAttachment,
    payload: { ...hookAttachment.payload, content: 3 },
  };
  assert.deepEqual(attachmentElement(malformed, callOf), {
    kind: "attachment",
    type: "hook_system_message",
    payload: malformed.payload,
    wireTexts: undefined,
    malformedHookOutput: {
      type: "hook_system_message",
      reason: "content: string",
    },
  });
});
