// SDK expectation: the shape of an assistant session entry that the
// cache expiry estimate reads (src/core/session/cache-expiry.ts;
// docs/specs/cache-timer.md). Facts pinned: the entry carries a parsable
// ISO `timestamp`, and its `message.usage.cache_creation` is the API
// reply's, with `ephemeral_5m_input_tokens` and
// `ephemeral_1h_input_tokens`; a synthetic assistant's usage wrote
// nothing. Evidence: docs/derisk/cache-lifetime/.
// FREE: answering shim.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { syntheticAssistantKind } from "../../src/core/session/entry-predicates.ts";
import { entryCacheExpiryEstimateMs } from "../../src/core/session/cache-expiry.ts";
import {
  readSessionEntries,
  type SessionEntry,
} from "../../src/core/session/file.ts";
import { timestampMs } from "../../src/core/session/record-time.ts";
import { startAnsweringShim } from "./answering-shim.ts";
import { assertVersions, query } from "./harness.ts";
import { scratchResumableSession } from "./resumable-session.ts";
import {
  HAIKU,
  toolCall,
  toolResult,
  writeFixture,
} from "./session-fixture.ts";

/** The assistant entries one resumed, shim-answered turn appends: the
 *  synthetic closer of the fixture's open turn, then the shim's reply. */
async function appendedAssistantEntries(): Promise<SessionEntry[]> {
  assertVersions();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clauctl-sdktest-"));
  const shim = await startAnsweringShim(() => ({
    text: "pong",
    cacheCreation: { ephemeral5mInputTokens: 0, ephemeral1hInputTokens: 7 },
  }));
  const resumableSession = scratchResumableSession(
    writeFixture(
      cwd,
      [
        toolCall("toolu_expiry", "Bash", "msg_expiry"),
        toolResult("toolu_expiry", 2),
      ],
      HAIKU,
    ),
    undefined,
  );
  const fixtureEntryCount = readSessionEntries(
    resumableSession.sessionFile,
  ).length;
  const liveQuery = query({
    prompt: "Reply pong.",
    options: {
      cwd,
      env: {
        ...resumableSession.env,
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
      },
      permissionMode: "dontAsk",
      resume: resumableSession.sessionId,
    },
  });
  try {
    for await (const frame of liveQuery) {
      if (frame.type === "result") break;
    }
  } finally {
    liveQuery.close();
    shim.close();
  }
  return readSessionEntries(resumableSession.sessionFile)
    .slice(fixtureEntryCount)
    .filter((entry) => entry.type === "assistant");
}

test("an assistant entry carries its timestamp and the reply's cache_creation", async () => {
  const startMs = Date.now();
  const assistantEntries = await appendedAssistantEntries();
  const endMs = Date.now();
  const replyEntries = assistantEntries.filter(
    (entry) => syntheticAssistantKind(entry) === undefined,
  );
  assert.ok(replyEntries.length > 0);
  for (const entry of replyEntries) {
    const entryTimestampMs = timestampMs(entry.timestamp);
    assert.ok(entryTimestampMs !== undefined, JSON.stringify(entry));
    assert.ok(entryTimestampMs >= startMs && entryTimestampMs <= endMs);
    assert.deepEqual(
      (entry.message as { usage: { cache_creation: unknown } }).usage
        .cache_creation,
      { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 7 },
    );
    assert.equal(
      entryCacheExpiryEstimateMs(entry),
      entryTimestampMs + 3_600_000,
    );
  }
  // A synthetic assistant records no request: its usage wrote nothing,
  // so it gives no estimate (tests/sdk/synthetic-assistant.test.ts).
  const syntheticEntries = assistantEntries.filter(
    (entry) => syntheticAssistantKind(entry) !== undefined,
  );
  assert.ok(syntheticEntries.length > 0);
  for (const entry of syntheticEntries) {
    assert.equal(entryCacheExpiryEstimateMs(entry), undefined);
  }
});
