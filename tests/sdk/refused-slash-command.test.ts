// Pins how the CLI records a slash command it refuses to run, against one
// it runs. Both prompts arrive with a uuid the client stamped.
// - Refused (`/remote-control`, unavailable headless): the session file
//   gets no `user` entry. The command line is a `system/local_command`
//   entry under a fresh uuid, with the stamped uuid in `submitUuid`; no
//   frame carries that fresh uuid, and no frame replays the prompt. The
//   output is a second `system/local_command` entry, child of the first,
//   whose uuid an `assistant` frame shares.
// - Run (`/cost`): the command line is a `user` entry under the stamped
//   uuid, and no entry has `submitUuid`.
// The merge relies on this to treat `submitUuid` as the entry's owner
// node (`submittedEntryId`, src/core/session/file.ts). Which commands the
// CLI refuses this way: docs/derisk/submit-uuid-alias/FINDINGS.md.
// FREE: answering shim; neither command calls the model.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  asSessionId,
  newEntryId,
  type EntryId,
  type SessionId,
} from "../../src/core/ids.ts";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import {
  messageContent,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { startAnsweringShim } from "./answering-shim.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";

interface Capture {
  refusedPromptId: EntryId;
  runPromptId: EntryId;
  frames: SdkFrame[];
  entries: SessionEntry[];
}

function stampedPrompt(entryId: EntryId, text: string): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

/** `/remote-control`, then at its result `/cost`, whose result ends the
 *  session. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("refused-slash-command");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const shim = await startAnsweringShim();
  const refusedPromptId = newEntryId();
  const runPromptId = newEntryId();
  const channel = inputChannel();
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  try {
    const liveQuery = query({
      prompt: channel.input,
      options: {
        env: {
          ...baseEnv(configDir),
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
        },
        cwd,
        permissionMode: "dontAsk",
      },
    });
    channel.push(stampedPrompt(refusedPromptId, "/remote-control"));
    let results = 0;
    for await (const frame of liveQuery) {
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "result") {
        results += 1;
        if (results === 1) channel.push(stampedPrompt(runPromptId, "/cost"));
        else channel.end();
      }
    }
    assert.ok(sessionId, "no system/init");
    const entries = readSessionEntries(
      sessionFilePath(configDir, cwd, sessionId),
    );
    return { refusedPromptId, runPromptId, frames, entries };
  } finally {
    shim.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

const capture = runSession();

const frameTypesWithUuid = (frames: SdkFrame[], uuid: string): string[] =>
  frames
    .filter((frame) => "uuid" in frame && frame.uuid === uuid)
    .map((frame) => frame.type);

test("a refused command's line is a system/local_command entry under a fresh uuid, naming the stamped uuid in submitUuid", async () => {
  const { refusedPromptId, frames, entries } = await capture;
  assert.deepEqual(
    entries.filter((entry) => entry.uuid === refusedPromptId),
    [],
    "no entry under the stamped uuid",
  );
  const commandLines = entries.filter(
    (entry) => entry.submitUuid !== undefined,
  );
  assert.equal(commandLines.length, 1, "one entry with submitUuid");
  const commandLine = commandLines[0]!;
  assert.deepEqual(
    {
      type: commandLine.type,
      subtype: commandLine.subtype,
      content: commandLine.content,
      submitUuid: commandLine.submitUuid,
    },
    {
      type: "system",
      subtype: "local_command",
      content: "/remote-control",
      submitUuid: refusedPromptId,
    },
  );
  assert.ok(commandLine.uuid !== undefined);
  assert.deepEqual(frameTypesWithUuid(frames, commandLine.uuid), []);
  assert.deepEqual(frameTypesWithUuid(frames, refusedPromptId), []);

  const outputs = entries.filter(
    (entry) => entry.parentUuid === commandLine.uuid,
  );
  assert.equal(outputs.length, 1, "one child of the command line");
  const output = outputs[0]!;
  assert.deepEqual(
    {
      type: output.type,
      subtype: output.subtype,
      submitUuid: output.submitUuid,
      commandOutcome: output["commandOutcome"],
    },
    {
      type: "system",
      subtype: "local_command",
      submitUuid: undefined,
      commandOutcome: { kind: "unavailable_headless" },
    },
  );
  assert.match(String(output.content), /^<local-command-stdout>/);
  assert.ok(output.uuid !== undefined);
  assert.deepEqual(frameTypesWithUuid(frames, output.uuid), ["assistant"]);
});

test("a command that runs keeps the stamped uuid on its user entry", async () => {
  const { runPromptId, entries } = await capture;
  const commandLines = entries.filter((entry) => entry.uuid === runPromptId);
  assert.equal(commandLines.length, 1, "one entry under the stamped uuid");
  assert.equal(commandLines[0]!.type, "user");
  assert.match(String(messageContent(commandLines[0]!)), /<command-name>/);
  assert.equal(commandLines[0]!.submitUuid, undefined);
});
