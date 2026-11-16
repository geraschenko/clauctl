import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  BetaMessage,
  BetaRawMessageStreamEvent,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import {
  beginMessage,
  foldStreamEvent,
  type StreamingMessage,
  withoutBlock,
} from "./streaming-message.ts";

// The fold only inspects type/index/content_block/delta, so partial stubs
// cast through unknown suffice (message_start's full BetaMessage, usage
// fields, etc. are irrelevant to rendering).
function event(shape: Record<string, unknown>): BetaRawMessageStreamEvent {
  return shape as unknown as BetaRawMessageStreamEvent;
}

function textStart(index: number, text = ""): BetaRawMessageStreamEvent {
  return event({
    type: "content_block_start",
    index,
    content_block: { type: "text", text, citations: null },
  });
}

function textDelta(index: number, text: string): BetaRawMessageStreamEvent {
  return event({
    type: "content_block_delta",
    index,
    delta: { type: "text_delta", text },
  });
}

function thinkingStart(index: number): BetaRawMessageStreamEvent {
  return event({
    type: "content_block_start",
    index,
    content_block: { type: "thinking", thinking: "", signature: "" },
  });
}

function thinkingDelta(
  index: number,
  thinking: string,
): BetaRawMessageStreamEvent {
  return event({
    type: "content_block_delta",
    index,
    delta: { type: "thinking_delta", thinking },
  });
}

const startMessage = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude",
  content: [],
  stop_reason: null,
  usage: { input_tokens: 1, output_tokens: 0 },
} as unknown as BetaMessage;

function run(events: BetaRawMessageStreamEvent[]): StreamingMessage {
  return events.reduce(foldStreamEvent, beginMessage(startMessage));
}

test("beginMessage keeps message_start's message, with no blocks", () => {
  assert.deepEqual(beginMessage(startMessage).partial, startMessage);
});

test("text deltas accumulate into one text block", () => {
  const streaming = run([
    event({ type: "message_start", message: {} }),
    textStart(0),
    textDelta(0, "Hello"),
    textDelta(0, ", world"),
    event({ type: "content_block_stop", index: 0 }),
    event({ type: "message_stop" }),
  ]);
  assert.deepEqual(streaming.partial.content, [
    { type: "text", text: "Hello, world", citations: null },
  ]);
});

test("thinking then text keeps block order", () => {
  const streaming = run([
    thinkingStart(0),
    thinkingDelta(0, "hmm"),
    thinkingDelta(0, "..."),
    textStart(1),
    textDelta(1, "answer"),
  ]);
  assert.deepEqual(streaming.partial.content, [
    { type: "thinking", thinking: "hmm...", signature: "" },
    { type: "text", text: "answer", citations: null },
  ]);
});

test("tool_use block comes from its start event; input_json deltas are not accumulated", () => {
  const streaming = run([
    event({
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "tu_1", name: "Bash", input: {} },
    }),
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"command":' },
    }),
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '"ls"}' },
    }),
  ]);
  assert.deepEqual(streaming.partial.content, [
    { type: "tool_use", id: "tu_1", name: "Bash", input: {} },
  ]);
});

test("every block type is kept; a delta it does not accumulate is ignored", () => {
  const streaming = run([
    event({
      type: "content_block_start",
      index: 0,
      content_block: { type: "redacted_thinking", data: "opaque" },
    }),
    textStart(1),
    textDelta(1, "visible"),
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "signature_delta", signature: "sig" },
    }),
  ]);
  assert.deepEqual(streaming.partial.content, [
    { type: "redacted_thinking", data: "opaque" },
    { type: "text", text: "visible", citations: null },
  ]);
});

test("fold is pure: earlier states are not mutated", () => {
  const first = run([textStart(0), textDelta(0, "a")]);
  const second = foldStreamEvent(first, textDelta(0, "b"));
  assert.deepEqual(first.partial.content, [
    { type: "text", text: "a", citations: null },
  ]);
  assert.deepEqual(second.partial.content, [
    { type: "text", text: "ab", citations: null },
  ]);
});

test("mismatched delta type for an existing block is ignored", () => {
  const streaming = run([textStart(0), thinkingDelta(0, "not text")]);
  assert.deepEqual(streaming.partial.content, [
    { type: "text", text: "", citations: null },
  ]);
});

test("an event type outside the SDK's declared union is ignored", () => {
  const streaming = run([
    textStart(0),
    textDelta(0, "hi"),
    event({ type: "content_block_ping", index: 0 }),
  ]);
  assert.deepEqual(streaming.partial.content, [
    { type: "text", text: "hi", citations: null },
  ]);
});

test("withoutBlock drops one block and keeps the others' indices", () => {
  const streamingMessage = withoutBlock(
    run([thinkingStart(0), textStart(1, "hi")]),
    0,
  );
  assert.equal(streamingMessage.blocks[0], undefined);
  assert.deepEqual(
    streamingMessage.partial.content.map((block) => block.type),
    ["text"],
  );
  const extended = foldStreamEvent(streamingMessage, textDelta(1, " there"));
  assert.equal(
    extended.partial.content[0]?.type === "text" &&
      extended.partial.content[0].text,
    "hi there",
  );
});
