import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "../../core/session/file.ts";
import { UNKNOWN_TOOL_CALL } from "../element/index.ts";
import { entryPlaceholder } from "./entry-placeholder.ts";

test("an empty assistant entry's placeholder is an empty text with its stop", () => {
  const placeholder = entryPlaceholder({
    type: "assistant",
    message: {
      usage: {},
      id: "m",
      role: "assistant",
      content: [],
      stop_reason: "max_tokens",
    },
  } as SessionEntry);
  assert.ok(placeholder.kind === "assistantText");
  assert.equal(placeholder.text, "");
  assert.equal(placeholder.apiMessageFacts.stopReason, "max_tokens");
});

test("an empty user turn's placeholder is an empty prompt part of its text kind", () => {
  assert.deepEqual(
    entryPlaceholder({ type: "system", subtype: "local_command", content: "" }),
    {
      kind: "userTurnPart",
      part: { kind: "prompt", text: "" },
      textKind: "injected",
    },
  );
});

test("an id-less result's placeholder is an unknown call's empty result", () => {
  const placeholder = entryPlaceholder({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", content: "lost" }],
    },
  });
  assert.ok(placeholder.kind === "toolResult");
  assert.equal(placeholder.call, UNKNOWN_TOOL_CALL);
  assert.equal(placeholder.result.content, "");
});
