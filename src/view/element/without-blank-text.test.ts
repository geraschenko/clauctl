import assert from "node:assert/strict";
import { test } from "node:test";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { ApiMessageFacts, Element } from "./element.ts";
import { withoutBlankText } from "./without-blank-text.ts";

test("withoutBlankText: drops whitespace-only text, keeps every other element", () => {
  const facts: ApiMessageFacts = {
    id: "msg_1",
    usage: { input_tokens: 1, output_tokens: 2 } as BetaUsage,
    stopReason: null,
  };
  const userText = (text: string): Element => ({
    kind: "userTurnPart",
    part: { kind: "prompt", text },
    textKind: "prompt",
  });
  const kept: Element[] = [
    { kind: "assistantText", text: "a", apiMessageFacts: facts },
    userText("b"),
    {
      kind: "thinking",
      text: " ",
      thinkingTime: { kind: "thought", seconds: undefined },
      apiMessageFacts: facts,
    },
    {
      kind: "userTurnPart",
      part: { kind: "bashOutput", stdout: "", stderr: "" },
      textKind: "prompt",
    },
  ];
  const blank: Element[] = [
    { kind: "assistantText", text: " \n", apiMessageFacts: facts },
    userText("\t"),
    { kind: "compactSummary", text: "" },
  ];
  assert.deepEqual(withoutBlankText([...blank, ...kept]), kept);
});
