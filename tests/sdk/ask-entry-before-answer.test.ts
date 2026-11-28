// SDK expectation: the CLI files a tool call's assistant entry while the
// call's permission ask is still open. The `permissionRequested` notice
// (`eventNotices`, src/view) relies on it: the event sits on `query`
// behind the call's assistant frame, so its node resolves, and `format
// transcript` prints the notice, only once that frame's entry is in the
// session file. If the CLI wrote the entry after the answer, a `tail`
// user would never see that the agent waits on them.
// LIVE: one haiku session, one denied Bash call.

import { asSessionId, type SessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../../src/core/generated/util.ts";
import {
  readSessionEntries,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";

function hasToolUseEntry(filePath: string, toolUseId: string): boolean {
  if (!existsSync(filePath)) return false;
  return readSessionEntries(filePath).some(
    (entry) =>
      entry.type === "assistant" &&
      isRecord(entry.message) &&
      Array.isArray(entry.message.content) &&
      entry.message.content.some(
        (block: unknown) =>
          isRecord(block) &&
          block.type === "tool_use" &&
          block.id === toolUseId,
      ),
  );
}

test("a call's assistant entry is filed while its ask is open", async () => {
  assertVersions();
  const configDir = makeConfigDir("ask-entry-before-answer");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  let sessionId: SessionId | undefined;
  let entryFiledWhileOpen: boolean | undefined;
  const liveQuery = query({
    prompt:
      "Run `touch probe.txt` as a Bash tool call, then reply with the single word DONE.",
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      // The permission prompt is under test: the mode stays unset and the
      // ask is answered here.
      canUseTool: async (_toolName, _input, { toolUseID }) => {
        assert.ok(sessionId !== undefined, "ask before init");
        const filePath = sessionFilePath(configDir, cwd, sessionId);
        // The CLI writes the file on its own schedule and signals nothing,
        // so the file is polled: up to ~6 s, far past its write lag, while
        // the ask stays unanswered.
        entryFiledWhileOpen = false;
        for (let waitMs = 50; waitMs <= 3200; waitMs *= 2) {
          if (hasToolUseEntry(filePath, toolUseID)) {
            entryFiledWhileOpen = true;
            break;
          }
          await delay(waitMs);
        }
        return { behavior: "deny", message: "probe: denied" };
      },
    },
  });
  try {
    for await (const message of liveQuery) {
      if (message.type === "system" && message.subtype === "init") {
        sessionId = asSessionId(message.session_id);
      }
      if (message.type === "result") break;
    }
  } finally {
    liveQuery.close();
    rmSync(cwd, { recursive: true, force: true });
  }
  assert.equal(entryFiledWhileOpen, true);
});
