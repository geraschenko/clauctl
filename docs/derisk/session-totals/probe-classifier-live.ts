// Probe, LIVE (haiku, one turn of two requests): does the real API bill
// auto mode's server-side permission classifier in a way the usage, the
// result frame's `modelUsage` or `cost-state` shows? Findings: FINDINGS.md.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/session-totals/probe-classifier-live.ts

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asSessionId } from "../../../src/core/ids.ts";
import {
  readSessionEntries,
  sessionFilePath,
} from "../../../src/core/session/file.ts";
import {
  assertVersions,
  baseEnv,
  makeConfigDir,
  query,
} from "../../../tests/sdk/harness.ts";

assertVersions();
const configDir = makeConfigDir("session-totals-classifier-live");
const cwd = mkdtempSync(join(tmpdir(), "session-totals-cwd-"));
// Bash is not pre-approved, so auto mode has the classifier judge the call;
// port 9 is closed, so the command does nothing.
const liveQuery = query({
  prompt:
    "Run exactly this with the Bash tool: curl -s http://127.0.0.1:9/x ; echo finished. Then reply with the word done.",
  options: {
    env: baseEnv(configDir),
    cwd,
    model: "claude-haiku-4-5-20251001",
    permissionMode: "auto",
  },
});
let sessionId = "";
for await (const frame of liveQuery) {
  const record = frame as unknown as Record<string, unknown>;
  if (frame.type === "assistant") {
    const message = record.message as {
      usage: unknown;
      content: { type: string }[];
    };
    console.log(
      JSON.stringify({
        assistant: message.content.map((block) => block.type),
        usage: message.usage,
      }),
    );
  } else if (frame.type === "result") {
    sessionId = String(record.session_id);
    console.log(
      JSON.stringify({
        total_cost_usd: record.total_cost_usd,
        usage: record.usage,
        modelUsage: record.modelUsage,
        permission_denials: record.permission_denials,
      }),
    );
  } else if (frame.type === "system") {
    console.log(JSON.stringify({ system: record.subtype }));
  }
}
liveQuery.close();
// close() ends the CLI process; give its exit handlers the file.
await new Promise((resolve) => setTimeout(resolve, 1500));
for (const entry of readSessionEntries(
  sessionFilePath(configDir, cwd, asSessionId(sessionId)),
)) {
  if (entry.type === "cost-state") console.log(JSON.stringify(entry));
}
process.exit(0);
