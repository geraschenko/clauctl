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
import {
  type SDKMessage,
  type SDKUserMessage,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import {
  messageContent,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";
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
  events: SDKMessage[];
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
  const events: SDKMessage[] = [];
  let sessionId: SessionId | undefined;
  let results = 0;
  let inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
  channel.push(userMessage("Reply with the single word OK."));
  try {
    for await (const message of liveQuery) {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
      events.push(message);
      if (message.type === "system" && message.subtype === "init") {
        sessionId = asSessionId(message.session_id);
      }
      if (message.type === "result") {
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
    events.map((message) => JSON.stringify(message)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { events, entries };
}

const capture = runSession();

/** The live frames carrying the command's output: those sharing the
 *  output entry's uuid. */
function outputFrames(events: SDKMessage[], entry: SessionEntry): SDKMessage[] {
  return events.filter(
    (message) => "uuid" in message && message.uuid === entry.uuid,
  );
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
  const { events, entries } = await capture;
  const frames = outputFrames(events, outputEntry(entries));
  assert.deepEqual(
    frames.map((frame) => frame.type),
    ["assistant"],
  );
  assert.equal(
    events.filter(
      (message) =>
        message.type === "system" && message.subtype === "local_command_output",
    ).length,
    0,
    "no local_command_output frame",
  );
});

test("a slash command's output entry names its command entry as parent", async () => {
  const { entries } = await capture;
  assert.equal(outputEntry(entries).parentUuid, commandEntry(entries).uuid);
});
