// The command hook run.ts registers on every hook event:
//   node hook.ts <mode> <log path> [<answered events, comma-separated>]
// Appends `{ key, first, input }` to the log. The first time its key (event
// + tool use or agent id) fires, it answers an answered event (every event
// when none are given) per <mode>, with text tagged `<TAG>-<event>` so the
// tests show where each answer lands:
//   additional-context  JSON hookSpecificOutput.additionalContext (CTX), on
//                       the events whose output declares it; nothing on
//                       the others
//   stdout              plain text on stdout (OUT)
//   system-message      JSON systemMessage (SYS)
//   exit2               text on stderr, exit 2 (ERR2)
//   exit1               text on stderr, exit 1 (ERR1)
// Calls it doesn't answer get the fixture answers that set up triggers:
// SessionStart watches <cwd>/watched.txt when it exists (FileChanged), and
// WorktreeCreate creates a git worktree and prints its path, which the CLI
// requires to enter it. An answered WorktreeCreate still creates the
// worktree; stdout mode prints its path as the stdout.
// Answering once per key bounds the loops a Stop answer starts.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";

/** The events whose hookSpecificOutput declares `additionalContext`
 *  (sdk.d.ts). Keyed by the SDK's type, so tsc fails when an event gains
 *  or loses the field. */
type AdditionalContextEvent = Extract<
  NonNullable<SyncHookJSONOutput["hookSpecificOutput"]>,
  { additionalContext?: unknown }
>["hookEventName"];
const ADDITIONAL_CONTEXT_EVENTS: Record<AdditionalContextEvent, true> = {
  Notification: true,
  PostModelSwitch: true,
  PostToolBatch: true,
  PostToolUse: true,
  PostToolUseFailure: true,
  PreToolUse: true,
  SessionStart: true,
  Setup: true,
  Stop: true,
  SubagentStart: true,
  SubagentStop: true,
  UserPromptExpansion: true,
  UserPromptSubmit: true,
};

const [mode, logPath, answeredArg] = process.argv.slice(2);
const answeredEvents = answeredArg?.split(",");
const input = JSON.parse(readFileSync(0, "utf8")) as {
  hook_event_name: string;
  tool_use_id?: string;
  agent_id?: string;
  cwd: string;
  name?: string;
};
const event = input.hook_event_name;
const key = `${event} ${input.tool_use_id ?? input.agent_id ?? ""}`;
const seen = existsSync(logPath)
  ? readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .some((line) => JSON.parse(line).key === key)
  : false;
appendFileSync(logPath, `${JSON.stringify({ key, first: !seen, input })}\n`);
if (seen) process.exit(0);

const answered = answeredEvents?.includes(event) ?? true;
if (logPath === undefined) throw new Error("usage: hook.ts <mode> <log path>");

if (event === "WorktreeCreate") {
  const path = `${input.cwd}-wt-${input.name ?? ""}`;
  execFileSync("git", ["worktree", "add", "-q", path], { cwd: input.cwd });
  if (!answered || mode === "stdout") {
    process.stdout.write(`${path}\n`);
    process.exit(0);
  }
}
if (!answered) {
  const watched = `${input.cwd}/watched.txt`;
  if (event === "SessionStart" && existsSync(watched)) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: event, watchPaths: [watched] },
      }),
    );
  }
  process.exit(0);
}

switch (mode) {
  case "additional-context":
    if (Object.hasOwn(ADDITIONAL_CONTEXT_EVENTS, event)) {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: event,
            additionalContext: `CTX-${event}`,
          },
        }),
      );
    }
    break;
  case "stdout":
    process.stdout.write(`OUT-${event}\n`);
    break;
  case "system-message":
    process.stdout.write(JSON.stringify({ systemMessage: `SYS-${event}` }));
    break;
  case "exit2":
    process.stderr.write(`ERR2-${event}\n`);
    process.exit(2);
    break;
  case "exit1":
    process.stderr.write(`ERR1-${event}\n`);
    process.exit(1);
    break;
  default:
    throw new Error(`unknown mode ${mode}`);
}
