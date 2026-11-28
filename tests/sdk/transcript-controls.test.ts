// SDK expectation: where the session file records the model and the
// permission mode a transcript shows. `entryModel` and
// `entryPermissionMode` (`TranscriptElements`, src/view) rely on it:
// - each assistant entry's `message.model` is the model that produced it,
//   so a `setModel` between turns shows as a different model on the next
//   turn's assistant entries;
// - each prompt's `user` entry carries `permissionMode`, the mode in force
//   when the prompt was sent, so a `setPermissionMode` between turns shows
//   on the next prompt's entry. That entry has a uuid, unlike the
//   `permission-mode` entry the CLI also writes, so it is in the daemon's
//   history and on display paths.
// Evidence: session 01f093c3 (native CLI, sonnet → opus), read 2026-12-01.
// LIVE: one session, two one-word turns (haiku, then sonnet).

import { asSessionId, type SessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type SDKUserMessage, query } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../../src/core/generated/util.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SONNET = "claude-sonnet-5-5";
const PROMPTS = [
  "reply with the single word one",
  "reply with the single word two",
];

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

/** Two turns; between them the model goes haiku → sonnet and the
 *  permission mode dontAsk → acceptEdits. */
async function runSession(): Promise<SessionEntry[]> {
  assertVersions();
  const configDir = makeConfigDir("transcript-controls");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const { input, push, end } = inputChannel();
  const liveQuery = query({
    prompt: input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      permissionMode: "dontAsk",
    },
  });
  let sessionId: SessionId | undefined;
  let results = 0;
  push(userMessage(PROMPTS[0]!));
  try {
    for await (const message of liveQuery) {
      if (message.type === "system" && message.subtype === "init") {
        sessionId = asSessionId(message.session_id);
      }
      if (message.type === "result") {
        results += 1;
        if (results === PROMPTS.length) break;
        await liveQuery.setModel(SONNET);
        await liveQuery.setPermissionMode("acceptEdits");
        push(userMessage(PROMPTS[1]!));
      }
    }
  } finally {
    end();
    liveQuery.close();
  }
  assert.ok(sessionId !== undefined, "no init message");
  const entries = readSessionEntries(
    sessionFilePath(configDir, cwd, sessionId),
  );
  rmSync(cwd, { recursive: true, force: true });
  return entries;
}

function promptEntry(entries: SessionEntry[], text: string): SessionEntry {
  const entry = entries.find(
    (candidate) =>
      candidate.type === "user" &&
      isRecord(candidate.message) &&
      candidate.message.content === text,
  );
  assert.ok(entry !== undefined, `no user entry for prompt "${text}"`);
  return entry;
}

test("the session file records model and permission mode per turn", async () => {
  const entries = await runSession();
  const firstPrompt = promptEntry(entries, PROMPTS[0]!);
  const secondPrompt = promptEntry(entries, PROMPTS[1]!);

  assert.ok(firstPrompt.uuid !== undefined && secondPrompt.uuid !== undefined);
  assert.equal(firstPrompt.permissionMode, "dontAsk");
  assert.equal(secondPrompt.permissionMode, "acceptEdits");

  const secondPromptIndex = entries.indexOf(secondPrompt);
  const assistantModels = (turn: SessionEntry[]): unknown[] =>
    turn
      .filter((entry) => entry.type === "assistant")
      .map((entry) =>
        isRecord(entry.message) ? entry.message.model : undefined,
      );
  const firstTurnModels = assistantModels(entries.slice(0, secondPromptIndex));
  const secondTurnModels = assistantModels(entries.slice(secondPromptIndex));
  assert.ok(firstTurnModels.length > 0 && secondTurnModels.length > 0);
  assert.deepEqual([...new Set(firstTurnModels)], [HAIKU]);
  assert.deepEqual([...new Set(secondTurnModels)], [SONNET]);
});
