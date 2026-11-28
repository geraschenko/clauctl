// SDK expectation: the classification table (docs/specs/session-tracker.md)
// for the rows the CLI writes when it resumes a file whose trailing turn
// has an unanswered call (docs/derisk/compact-boundary-injection/
// README-20260922.md, "Resume synthetics are written to the file"): the
// healed `tool_result` and the "No response requested." closer (2.1.332
// writes no "Continue from where you left off." user for this shape; 2.1.280
// did). For each, `expectsSdkTwin(entry)` must
// agree with whether the resumed query stream carries its uuid: `expected`
// when it does, `none` when it does not, `possible` either way.
// Free: the answering shim stands in for the API.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { expectsSdkTwin } from "../../src/core/agent-state/index.ts";
import type { TwinExpectation } from "../../src/core/protocol/index.ts";
import {
  readSessionEntries,
  type SessionEntry,
} from "../../src/core/session/file.ts";
import { startAnsweringShim } from "./answering-shim.ts";
import { assertVersions } from "./harness.ts";
import { scratchResumableSession } from "./resumable-session.ts";
import {
  toolCall,
  toolResult,
  writeFixture,
  HAIKU,
} from "./session-fixture.ts";

const UNANSWERED = "toolu_resume_unanswered";

function messageText(entry: SessionEntry): string {
  return JSON.stringify(entry.message ?? null);
}

test("resume synthetics: expectsSdkTwin agrees with the resumed query stream", async () => {
  assertVersions();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "resume-synthetics-cwd-"));
  const shim = await startAnsweringShim();
  try {
    const resumableSession = scratchResumableSession(
      writeFixture(
        cwd,
        [
          toolCall("toolu_resume_answered", "Bash", "msg_resume"),
          toolCall(UNANSWERED, "Bash", "msg_resume"),
          toolResult("toolu_resume_answered", 2),
          {
            type: "system",
            subtype: "turn_duration",
            durationMs: 5,
            isMeta: false,
          },
        ],
        HAIKU,
      ),
      undefined,
    );
    const resumed: SDKMessage[] = [];
    const turn = query({
      prompt: "Reply with exactly the word pong.",
      options: {
        cwd,
        resume: resumableSession.sessionId,
        env: {
          ...resumableSession.env,
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
        },
        permissionMode: "dontAsk",
      },
    });
    for await (const message of turn) {
      resumed.push(message);
      if (message.type === "result") break;
    }
    turn.close();

    const appended = readSessionEntries(resumableSession.sessionFile).slice(
      resumableSession.entries.length,
    );
    const synthetics = {
      healedResult: appended.find(
        (entry) =>
          entry.type === "user" &&
          messageText(entry).includes(`"tool_use_id":"${UNANSWERED}"`),
      ),
      closer: appended.find(
        (entry) =>
          entry.type === "assistant" &&
          messageText(entry).includes("No response requested."),
      ),
    };
    const streamUuids = new Set(resumed.map((message) => message.uuid));
    const verdicts = Object.entries(synthetics).map(([name, entry]) => {
      assert.ok(entry?.uuid !== undefined, `${name} written to the file`);
      const twinExpectation = expectsSdkTwin(entry);
      const agreeingTwin: TwinExpectation =
        twinExpectation === "possible"
          ? "possible"
          : streamUuids.has(entry.uuid)
            ? "expected"
            : "none";
      return { name, twinExpectation, agreeingTwin };
    });
    assert.deepEqual(
      Object.fromEntries(
        verdicts.map((verdict) => [verdict.name, verdict.twinExpectation]),
      ),
      Object.fromEntries(
        verdicts.map((verdict) => [verdict.name, verdict.agreeingTwin]),
      ),
      "expectsSdkTwin (actual) vs the twins the resumed query stream agrees with (expected)",
    );
  } finally {
    shim.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
