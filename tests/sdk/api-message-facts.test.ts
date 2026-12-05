// SDK expectation: where an assistant message's `usage` and `stop_reason`
// are final, which `ApiMessageFacts` (src/view/element/element.ts) carries onto
// every element. The CLI files one content block per session entry, each
// with the message's final usage and stop_reason (so a run counts a
// message's thinking tokens once: `amountKey`, thinking-element-view.ts);
// live assistant frames and the entry of an interrupted message carry
// partial usage without `output_tokens_details` and `stop_reason: null`
// (so null is not an abnormal stop: abnormal-stop.ts). Evidence:
// docs/derisk/stream-classification/captures/,
// docs/derisk/echoed-message-placement/captures/. LIVE: one haiku
// session, ~3 calls.

import { asSessionId, type SessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  SDKAssistantMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import { isRecord } from "../../src/core/generated/util.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SYNTHETIC_MODEL = "<synthetic>";

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

interface Capture {
  frames: SdkFrame[];
  entries: SessionEntry[];
  /** The id of the API message the second turn interrupted. */
  interruptedId: string;
}

/** A Bash turn (thinking, a call, a reply: split entries), then a long
 *  reply interrupted at its first text delta. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("api-message-facts");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const prompts = [
    "Run `echo probe` as a Bash tool call, then reply with the single word DONE.",
    "Count from 1 to 400, one number per line, with no other text.",
  ];
  const resolveTurnEnds: (() => void)[] = [];
  const turnEnds = prompts.map(
    () => new Promise<void>((resolve) => resolveTurnEnds.push(resolve)),
  );
  async function* input(): AsyncGenerator<SDKUserMessage> {
    for (const [index, prompt] of prompts.entries()) {
      yield userMessage(prompt);
      await turnEnds[index];
    }
  }
  const liveQuery = query({
    prompt: input(),
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      allowedTools: ["Bash"],
      permissionMode: "auto",
      includePartialMessages: true,
    },
  });
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  let results = 0;
  let streamingId: string | undefined;
  let interruptedId: string | undefined;
  try {
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "stream_event" && results === 1) {
        const event = frame.event;
        if (event.type === "message_start") {
          streamingId = event.message.id;
        } else if (
          interruptedId === undefined &&
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          interruptedId = streamingId;
          await liveQuery.interrupt();
        }
      }
      if (frame.type === "result") {
        resolveTurnEnds[results]?.();
        results += 1;
        if (results === prompts.length) break;
      }
    }
  } finally {
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  assert.ok(interruptedId, "the second turn streamed no text");
  const entries = readSessionEntries(
    sessionFilePath(configDir, cwd, sessionId),
  );
  rmSync(cwd, { recursive: true, force: true });
  // Diagnostics for a failing run.
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  return { frames, entries, interruptedId };
}

const capture = runSession();

interface CapturedApiMessageFacts {
  id: string;
  model: string;
  stopReason: unknown;
  usage: Record<string, unknown>;
}

function entryApiMessageFacts(
  entry: SessionEntry,
): CapturedApiMessageFacts | undefined {
  const message = entry.message;
  if (
    entry.type !== "assistant" ||
    !isRecord(message) ||
    typeof message.id !== "string" ||
    typeof message.model !== "string" ||
    !isRecord(message.usage)
  ) {
    return undefined;
  }
  return {
    id: message.id,
    model: message.model,
    stopReason: message.stop_reason,
    usage: message.usage,
  };
}

function hasNoOutputDetails(usage: Record<string, unknown>): boolean {
  return (usage.output_tokens_details ?? null) === null;
}

test("every assistant entry carries a string message id, a content block array, a usage record and a string or null stop_reason, an interrupted one included", async () => {
  const { entries, interruptedId } = await capture;
  const messages = entries
    .filter((entry) => entry.type === "assistant")
    .map((entry) => (isRecord(entry.message) ? entry.message : {}));
  assert.ok(
    messages.some((message) => message.id === interruptedId),
    "no interrupted entry",
  );
  for (const message of messages) {
    assert.equal(typeof message.id, "string");
    assert.ok(Array.isArray(message.content), "content is not an array");
    assert.ok(isRecord(message.usage), "usage is not a record");
    assert.ok(
      typeof message.stop_reason === "string" || message.stop_reason === null,
      "stop_reason is neither a string nor null",
    );
  }
});

test("split entries of one API message carry identical usage and the final stop_reason", async () => {
  const { entries, interruptedId } = await capture;
  const byId = new Map<string, CapturedApiMessageFacts[]>();
  for (const apiMessageFacts of entries.flatMap(
    (entry) => entryApiMessageFacts(entry) ?? [],
  )) {
    if (
      apiMessageFacts.model === SYNTHETIC_MODEL ||
      apiMessageFacts.id === interruptedId
    ) {
      continue;
    }
    byId.set(apiMessageFacts.id, [
      ...(byId.get(apiMessageFacts.id) ?? []),
      apiMessageFacts,
    ]);
  }
  const splitMessageGroups = [...byId.values()].filter(
    (group) => group.length > 1,
  );
  assert.ok(
    splitMessageGroups.length > 0,
    "no API message split across entries",
  );
  for (const group of byId.values()) {
    const [first, ...rest] = group;
    assert.ok(first);
    assert.ok(
      first.stopReason === "end_turn" || first.stopReason === "tool_use",
      `${first.id}: stop_reason ${String(first.stopReason)}`,
    );
    assert.ok(
      isRecord(first.usage.output_tokens_details) &&
        typeof first.usage.output_tokens_details.thinking_tokens === "number",
      `${first.id}: no thinking_tokens`,
    );
    for (const other of rest) {
      assert.equal(other.stopReason, first.stopReason);
      assert.deepEqual(other.usage, first.usage);
    }
  }
});

test("live assistant frames carry partial usage without output_tokens_details and stop_reason null", async () => {
  const { frames } = await capture;
  const assistantFrames = frames.filter(
    (frame): frame is SDKAssistantMessage =>
      frame.type === "assistant" &&
      frame.parent_tool_use_id === null &&
      frame.message.model !== SYNTHETIC_MODEL,
  );
  assert.ok(assistantFrames.length >= 3);
  for (const frame of assistantFrames) {
    assert.equal(frame.message.stop_reason, null);
    assert.ok(
      hasNoOutputDetails(
        frame.message.usage as unknown as Record<string, unknown>,
      ),
      `${frame.message.id}: output_tokens_details present`,
    );
  }
});

test("an interrupted message's entries carry partial usage and stop_reason null", async () => {
  const { entries, interruptedId } = await capture;
  const interrupted = entries.flatMap((entry) => {
    const apiMessageFacts = entryApiMessageFacts(entry);
    return apiMessageFacts?.id === interruptedId ? [apiMessageFacts] : [];
  });
  assert.ok(interrupted.length > 0, "the interrupted message has no entry");
  for (const apiMessageFacts of interrupted) {
    assert.equal(apiMessageFacts.stopReason, null);
    assert.ok(hasNoOutputDetails(apiMessageFacts.usage));
  }
});
