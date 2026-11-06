import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  DEFAULT_SOURCE,
  parseShow,
} from "../view/presentation-policy/index.ts";
import { DEFAULT_MESSAGE_FORMAT_OPTIONS } from "./messages.ts";
import { formatSdkMessage, newFormatState } from "./sdk-message.ts";

// Only the fields formatSdkMessage reads.
const readCall = {
  type: "assistant",
  message: {
    content: [
      {
        type: "tool_use",
        id: "r1",
        name: "Read",
        input: { file_path: "a.ts" },
      },
    ],
    stop_reason: "tool_use",
  },
} as unknown as SDKMessage;

function readResult(isError: boolean): SDKMessage {
  return {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "r1",
          content: isError ? "boom" : "ok",
          is_error: isError,
        },
      ],
    },
  } as unknown as SDKMessage;
}

test("events: a coalesced call prints its one-line header, its result the result row", () => {
  const formatState = newFormatState();
  const options = DEFAULT_MESSAGE_FORMAT_OPTIONS;
  assert.equal(
    formatSdkMessage(readCall, formatState, options),
    "== assistant ==\nRead(a.ts)",
  );
  assert.equal(
    formatSdkMessage(readResult(false), formatState, options),
    "Read(a.ts) → ok",
  );
});

test("events: an error result prints at its call's level raised to one-line", () => {
  const formatState = newFormatState();
  const options = DEFAULT_MESSAGE_FORMAT_OPTIONS;
  formatSdkMessage(readCall, formatState, options);
  assert.equal(
    formatSdkMessage(readResult(true), formatState, options),
    "Read(a.ts) → error: boom",
  );
});

test("events: a hidden element prints at one-line", () => {
  const formatState = newFormatState();
  const options = {
    ...DEFAULT_MESSAGE_FORMAT_OPTIONS,
    presentationPolicy: [DEFAULT_SOURCE, parseShow("tool:Read=hidden")],
  };
  assert.equal(
    formatSdkMessage(readCall, formatState, options),
    "== assistant ==\nRead(a.ts)",
  );
});
