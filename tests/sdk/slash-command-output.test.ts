// SDK expectation: a local slash command's output (`/cost`, which the CLI
// runs as `/usage`) streams as an `assistant` frame (not the SDK type's
// `system/local_command_output`) whose uuid is the uuid of the session entry recording the same output (a
// `system/local_command` entry holding `<local-command-stdout>`), and that
// entry's `parentUuid` names the entry of its command (the user entry
// holding `<command-name>`). The TUI transcript relies on the uuid and
// the parent link to place the output under its command
// (src/tui/transcript/transcript.ts, `moveOutputUnderCommand`).
// The command follows a model turn, as it does in a conversation. LIVE:
// one haiku session, one call.

import { newEntryId, asSessionId, type SessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import {
  messageContent,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";

const HAIKU = "claude-haiku-4-5-20251001";
/** No step ends the session if the command never reports: a quiet stream
 *  this long does, so the assertions report instead. */
const INACTIVITY_MS = 20_000;

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    uuid: newEntryId(),
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

interface Capture {
  frames: SdkFrame[];
  entries: SessionEntry[];
}

/** A one-word turn; at its result `/cost`; the command's own result (or
 *  a quiet stream) ends the session. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("slash-command-output");
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      permissionMode: "dontAsk",
    },
  });
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  let results = 0;
  let inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
  channel.push(userMessage("Reply with the single word OK."));
  try {
    for await (const frame of liveQuery) {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "result") {
        results += 1;
        if (results === 1) {
          channel.push(userMessage("/cost"));
        } else {
          channel.end();
        }
      }
    }
  } finally {
    clearTimeout(inactivity);
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  const filePath = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(filePath);
  rmSync(cwd, { recursive: true, force: true });
  // Diagnostics for a failing run: what the query stream said, next to the file.
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { frames, entries };
}

const capture = runSession();

/** The live frames carrying the command's output: those sharing the
 *  output entry's uuid. */
function outputFrames(frames: SdkFrame[], entry: SessionEntry): SdkFrame[] {
  return frames.filter((frame) => "uuid" in frame && frame.uuid === entry.uuid);
}

/** The one session entry recording the command's output. */
function outputEntry(entries: SessionEntry[]): SessionEntry {
  const outputs = entries.filter(
    (entry) =>
      entry.type === "system" &&
      entry.subtype === "local_command" &&
      typeof entry.content === "string" &&
      entry.content.startsWith("<local-command-stdout>"),
  );
  assert.equal(outputs.length, 1, "one system/local_command with stdout");
  return outputs[0]!;
}

/** The one user entry recording the command itself. */
function commandEntry(entries: SessionEntry[]): SessionEntry {
  const commands = entries.filter((entry) => {
    const content = messageContent(entry);
    return (
      entry.type === "user" &&
      typeof content === "string" &&
      content.includes("<command-name>")
    );
  });
  assert.equal(commands.length, 1, "one <command-name> user entry");
  return commands[0]!;
}

test("a slash command's output streams as one assistant frame sharing its uuid with the file's system/local_command entry", async () => {
  const { frames, entries } = await capture;
  const commandOutputFrames = outputFrames(frames, outputEntry(entries));
  assert.deepEqual(
    commandOutputFrames.map((frame) => frame.type),
    ["assistant"],
  );
  assert.equal(
    frames.filter(
      (frame) =>
        frame.type === "system" && frame.subtype === "local_command_output",
    ).length,
    0,
    "no local_command_output frame",
  );
});

test("a slash command's output entry names its command entry as parent", async () => {
  const { entries } = await capture;
  assert.equal(outputEntry(entries).parentUuid, commandEntry(entries).uuid);
});
