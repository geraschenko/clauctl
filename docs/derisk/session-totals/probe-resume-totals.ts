// Probe: what do result frames report as the running cost across five
// query() calls on one session (each resumed from the last), and when does
// the CLI write a `cost-state` entry? Runs against the answering shim, so
// it costs nothing. Findings: FINDINGS.md.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/session-totals/probe-resume-totals.ts

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startAnsweringShim } from "../../../tests/sdk/answering-shim.ts";
import { assertVersions, query } from "../../../tests/sdk/harness.ts";
import { scratchResumableSession } from "../../../tests/sdk/resumable-session.ts";
import {
  HAIKU,
  toolCall,
  toolResult,
  writeFixture,
} from "../../../tests/sdk/session-fixture.ts";

assertVersions();
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "session-totals-cwd-"));
const shim = await startAnsweringShim();
const resumableSession = scratchResumableSession(
  writeFixture(
    cwd,
    [
      toolCall("toolu_totals", "Bash", "msg_totals"),
      toolResult("toolu_totals", 2),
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

function costStates(): unknown[] {
  return fs
    .readFileSync(resumableSession.sessionFile, "utf8")
    .split("\n")
    .filter((line) => line.startsWith('{"type":"cost-state"'))
    .map((line) => {
      const entry = JSON.parse(line) as Record<string, unknown>;
      return entry.totalCostUSD;
    });
}

// The CLI of run 4 is killed outright, so it runs no exit handler.
for (const run of [1, 2, 3, 4, 5]) {
  const liveQuery = query({
    prompt: `Reply with exactly the word pong (${run}).`,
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
  for await (const frame of liveQuery) {
    if (frame.type === "result") {
      const result = frame as unknown as Record<string, unknown>;
      console.log(
        JSON.stringify({
          run,
          total_cost_usd: result.total_cost_usd,
          modelUsageCostUSD: Object.values(
            result.modelUsage as Record<string, { costUSD: number }>,
          ).map((usage) => usage.costUSD),
          costStatesBeforeClose: costStates().length,
        }),
      );
      // Leaving the loop ends the query, which lets the CLI exit cleanly,
      // so the kill comes first.
      if (run === 4) {
        for (const pid of execFileSync("pgrep", ["-P", String(process.pid)], {
          encoding: "utf8",
        })
          .trim()
          .split("\n")) {
          process.kill(Number(pid), "SIGKILL");
        }
      }
      break;
    }
  }
  liveQuery.close();
  // close() ends the CLI process; give its exit handlers the file.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  console.log(JSON.stringify({ run, costStatesAfterClose: costStates() }));
}
await shim.close?.();
process.exit(0);
