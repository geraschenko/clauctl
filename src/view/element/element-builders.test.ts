import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  assistantElements,
  entryElements,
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
    thinkingTime: { kind: "thought", seconds: 3 },
  });
  const apiMessageFacts = {
    id: "msg_1",
    usage: message.usage,
    stopReason: "max_tokens",
  };
  assert.deepEqual(elements, [
    {
      kind: "thinking",
      text: "",
      thinkingTime: { kind: "thought", seconds: 3 },
      apiMessageFacts,
    },
    {
      kind: "thinking",
      text: "",
      thinkingTime: { kind: "thought", seconds: 3 },
      apiMessageFacts,
    },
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
    {
      cwd: undefined,
      thinkingTime: { kind: "thought", seconds: undefined },
    },
  );
  assert.ok(element?.kind === "thinking");
  assert.equal(element.apiMessageFacts.stopReason, null);
  assert.ok(!("thinkingSeconds" in element));
});

test("userMessageElements: an interrupt marker alone", () => {
  assert.deepEqual(
    userMessageElements(
      [{ kind: "prompt", text: "beside it" }],
      "[Request interrupted by user]",
      "injected",
    ),
    [{ kind: "interruptMarker", text: "[Request interrupted by user]" }],
  );
});

test("userMessageElements: otherwise its parts with the text kind", () => {
  assert.deepEqual(
    userMessageElements(
      [{ kind: "prompt", text: "a question" }],
      undefined,
      "prompt",
    ),
    [
      {
        kind: "userTurnPart",
        part: { kind: "prompt", text: "a question" },
        textKind: "prompt",
      },
    ],
  );
});

test("entryElements: an attachment's hook output with the call it names; any other attachment as itself, a malformed one with why", () => {
  const call = { name: "Bash", input: { command: "ls" } };
  const callOf = (toolCallId: string) =>
    toolCallId === "t1" ? call : undefined;
  const payload = {
    type: "hook_system_message",
    hookName: "PostToolUse:Bash",
    hookEvent: "PostToolUse",
    toolUseID: "t1",
    content: "listed",
  };
  const [hookOutput] = entryElements(
    { type: "attachment", attachment: payload },
    undefined,
    callOf,
  );
  assert.ok(hookOutput?.kind === "hookOutput");
  assert.deepEqual(hookOutput.hookOutput, {
    hookName: "PostToolUse:Bash",
    hookEvent: "PostToolUse",
    toolUseId: "t1",
    detail: { kind: "message", content: "listed" },
  });
  assert.equal(hookOutput.call, call);
  const malformedPayload = { ...payload, content: 3 };
  const [malformed] = entryElements(
    { type: "attachment", attachment: malformedPayload },
    undefined,
    callOf,
  );
  assert.ok(malformed?.kind === "attachment");
  assert.equal(malformed.type, "hook_system_message");
  assert.equal(malformed.payload, malformedPayload);
  assert.deepEqual(malformed.malformedHookOutput, {
    type: "hook_system_message",
    reason: "content: string",
  });
});

const NO_CALLS = (): undefined => undefined;

test("entryElements: an assistant entry's blocks with the entry's cwd and seconds", () => {
  const entry: SessionEntry = {
    type: "assistant",
    cwd: "/repo",
    message: betaMessage(
      [
        { type: "thinking", thinking: "hmm", signature: "sig" },
        { type: "tool_use", id: "t1", name: "Read", input: {} },
      ],
      "tool_use",
    ),
  };
  const [thinking, tool] = entryElements(entry, 2, NO_CALLS);
  assert.ok(thinking.kind === "thinking");
  assert.deepEqual(thinking.thinkingTime, { kind: "thought", seconds: 2 });
  assert.ok(tool?.kind === "tool");
  assert.equal(tool.cwd, "/repo");
});

test("entryElements: an assistant entry with no elements gives none", () => {
  const entry: SessionEntry = {
    type: "assistant",
    message: betaMessage([], "max_tokens"),
  };
  assert.deepEqual(entryElements(entry, undefined, NO_CALLS), []);
});

test("entryElements: tool results through their calls; id-less ones give none", () => {
  const call = { name: "Bash", input: { command: "ls" } };
  const resultEntry = (content: unknown[]): SessionEntry => ({
    type: "user",
    cwd: "/repo",
    message: { role: "user", content },
  });
  const [element] = entryElements(
    resultEntry([{ type: "tool_result", tool_use_id: "t1", content: "ok" }]),
    undefined,
    (id) => (id === "t1" ? call : undefined),
  );
  assert.ok(element.kind === "toolResult");
  assert.equal(element.call, call);
  assert.equal(element.cwd, "/repo");
  assert.equal(element.result.toolUseId, "t1");
  assert.deepEqual(
    entryElements(
      resultEntry([{ type: "tool_result", content: "lost" }]),
      undefined,
      NO_CALLS,
    ),
    [],
  );
});

test("entryElements: a user turn's parts; an interrupt as its marker; no parts gives none", () => {
  const userEntry = (content: unknown): SessionEntry => ({
    type: "user",
    message: { role: "user", content },
  });
  assert.deepEqual(entryElements(userEntry("hello"), undefined, NO_CALLS), [
    {
      kind: "userTurnPart",
      part: { kind: "prompt", text: "hello" },
      textKind: "prompt",
    },
  ]);
  assert.deepEqual(
    entryElements(
      userEntry([{ type: "text", text: "[Request interrupted by user]" }]),
      undefined,
      NO_CALLS,
    ),
    [{ kind: "interruptMarker", text: "[Request interrupted by user]" }],
  );
  assert.deepEqual(
    entryElements(
      { type: "system", subtype: "local_command", content: "" },
      undefined,
      NO_CALLS,
    ),
    [],
  );
});

test("entryElements: a user entry's text, then its results", () => {
  const call = { name: "Bash", input: { command: "ls" } };
  const elements = entryElements(
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "text", text: "and also this" },
          { type: "tool_result", tool_use_id: "t1", content: "ok" },
        ],
      },
    },
    undefined,
    (id) => (id === "t1" ? call : undefined),
  );
  assert.deepEqual(
    elements.map((element) => element.kind),
    ["userTurnPart", "toolResult"],
  );
  assert.ok(elements[1]?.kind === "toolResult");
  assert.equal(elements[1].call, call);
});

test("entryElements: a compaction boundary with its trigger; other entries as their one element", () => {
  assert.deepEqual(
    entryElements(
      {
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: { trigger: "auto", preTokens: 9000, postTokens: 900 },
      },
      undefined,
      NO_CALLS,
    ),
    [
      {
        kind: "compactBoundary",
        trigger: "auto",
        preTokens: 9000,
        postTokens: 900,
      },
    ],
  );
  assert.deepEqual(
    entryElements({ type: "mode", mode: "normal" }, undefined, NO_CALLS),
    [{ kind: "other", summary: "normal" }],
  );
});
