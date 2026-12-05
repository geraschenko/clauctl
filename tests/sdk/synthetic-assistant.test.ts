// SDK expectation: the two `<synthetic>` assistant rows of the classification
// table (docs/stream-merging.md). (a) A resumed CLI closes a turn the file
// left open by an interrupt with an assistant entry — model `<synthetic>`,
// "No response requested." (NO_RESPONSE_REQUESTED) — that it persists with the next prompt and never
// emits to the SDK consumer: session-only. (b) An API-error synthetic
// (`isApiErrorMessage: true`) is emitted on the query stream with the uuid the
// file records: shared. `expectsSdkTwin` must agree with both. LIVE: two
// short haiku sessions plus one failing query, ~4 calls.

import { newSessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import { expectsSdkTwin } from "../../src/core/agent-state/index.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { NO_RESPONSE_REQUESTED } from "../../src/tui/transcript/index.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
    origin: { kind: "human" },
  };
}

/** Streaming input that yields the given message and then stays open
 *  until `end`, so the CLI keeps the session alive for an interrupt. */
function openInput(first: SDKUserMessage): {
  input: AsyncIterable<SDKUserMessage>;
  end: () => void;
} {
  let end!: () => void;
  const closed = new Promise<void>((resolve) => {
    end = resolve;
  });
  return {
    end,
    input: (async function* () {
      yield first;
      await closed;
    })(),
  };
}

function isSyntheticAssistant(entry: SessionEntry): boolean {
  return (
    entry.type === "assistant" &&
    (entry.message as { model?: unknown }).model === "<synthetic>"
  );
}

test("resume turn closer: session-only; API-error synthetic: shared", async () => {
  assertVersions();
  const configDir = makeConfigDir("synthetic-assistant");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const sessionId = newSessionId();
  const options = {
    env: baseEnv(configDir),
    cwd,
    model: HAIKU,
    permissionMode: "auto" as const,
  };
  try {
    // Turn 1: interrupt mid-generation, so the file ends in
    // "[Request interrupted by user]" with no assistant reply.
    const first = openInput(
      userMessage("Count slowly from 1 to 200, one number per line."),
    );
    const interruptedQuery = query({
      prompt: first.input,
      options: { ...options, sessionId, includePartialMessages: true },
    });
    // Interrupt once: a control request still pending when the CLI exits is
    // rejected with the error described at the failedQuery loop below.
    let interrupted = false;
    for await (const frame of interruptedQuery) {
      if (frame.type === "stream_event" && !interrupted) {
        interrupted = true;
        await interruptedQuery.interrupt();
        first.end();
      }
      if (frame.type === "result") break;
    }
    interruptedQuery.close();

    // Turn 2: resume and prompt. The CLI writes the closer with this prompt.
    const resumedFrames: SdkFrame[] = [];
    const resumedQuery = query({
      prompt: "Reply with exactly the word pong.",
      options: { ...options, resume: sessionId },
    });
    for await (const frame of resumedQuery) resumedFrames.push(frame);
    resumedQuery.close();

    const entries = readSessionEntries(
      sessionFilePath(configDir, cwd, sessionId),
    );
    const closers = entries.filter(isSyntheticAssistant);
    assert.equal(closers.length, 1, "expected one resume turn closer");
    const closer = closers[0]!;
    assert.notEqual(closer.isApiErrorMessage, true);
    // The TUI hides this text (suppressNoResponse).
    assert.deepEqual(
      (closer.message as { content: readonly { text?: string }[] }).content
        .map((block) => block.text)
        .join(""),
      NO_RESPONSE_REQUESTED,
    );
    assert.ok(
      !resumedFrames.some((frame) => frame.uuid === closer.uuid),
      "the query stream must not carry the closer",
    );
    assert.equal(expectsSdkTwin(closer), "none");

    // A query against a model that does not exist yields an API-error
    // synthetic on the stream, and the file records it under the same uuid.
    const failedSessionId = newSessionId();
    const failedFrames: SdkFrame[] = [];
    const failedQuery = query({
      prompt: "hi",
      options: {
        ...options,
        model: "no-such-model",
        sessionId: failedSessionId,
      },
    });
    // SDK quirk: an error result followed by a non-zero CLI exit makes the
    // query iterator throw `errorClass: "error_result"` after it has
    // delivered every message, so the messages are all in `failed`.
    try {
      for await (const frame of failedQuery) failedFrames.push(frame);
    } catch (error) {
      assert.equal(
        (error as { errorClass?: string }).errorClass,
        "error_result",
      );
    }
    failedQuery.close();
    const failedEntries = readSessionEntries(
      sessionFilePath(configDir, cwd, failedSessionId),
    );
    const apiErrors = failedEntries.filter(
      (entry) =>
        isSyntheticAssistant(entry) && entry.isApiErrorMessage === true,
    );
    assert.equal(apiErrors.length, 1, "expected one API-error synthetic");
    const apiError = apiErrors[0]!;
    assert.ok(
      failedFrames.some((frame) => frame.uuid === apiError.uuid),
      "the query stream must carry the API-error synthetic",
    );
    assert.equal(expectsSdkTwin(apiError), "expected");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
