import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { AssistantElement } from "../../view/element/index.ts";
import { AssistantMessageComponent } from "./assistant-message.ts";
import {
  OSC133_OUTPUT_START,
  OSC133_PROMPT_END,
  OSC133_PROMPT_START,
} from "./prompt-zone.ts";

const ZONE_START = OSC133_PROMPT_START;
const ZONE_END = OSC133_PROMPT_END + OSC133_OUTPUT_START;

const text = (body: string): AssistantElement => ({
  kind: "assistantText",
  text: body,
  apiMessageFacts: {
    id: "msg_1",
    usage: { input_tokens: 1, output_tokens: 1 } as BetaUsage,
    stopReason: "end_turn",
  },
});

test("the OSC 133 zone wraps the message inside its outer blank lines", () => {
  const lines = new AssistantMessageComponent(
    [text("first"), text("second")],
    () => "collapsed",
  ).render(40);
  assert.equal(lines.length, 5);
  assert.equal(lines[0], "");
  assert.ok(lines[1]!.startsWith(ZONE_START));
  assert.equal(lines[2], "");
  assert.ok(lines[3]!.startsWith(ZONE_END));
  assert.equal(lines[4], "");
});

test("one-line elements touch, with no outer blank lines", () => {
  const lines = new AssistantMessageComponent(
    [text("first"), text("second")],
    () => "one-line",
  ).render(40);
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.startsWith(ZONE_START));
  assert.ok(lines[1]!.startsWith(ZONE_END));
  // Each one-line text carries its glyph.
  assert.match(stripVTControlCharacters(lines[0]!), /● first/u);
  assert.match(stripVTControlCharacters(lines[1]!), /● second/u);
});
