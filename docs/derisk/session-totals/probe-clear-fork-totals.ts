// Probe: what do result frames and `cost-state` entries report (a) across
// several turns of one query(), (b) across a `/clear` in that query, and
// (c) in a fork of the first session, (d) after a rewind of it
// (`resumeSessionAt`, what clauctl's set-context does), and (e) in a turn
// that runs a sub-agent? Runs against the answering shim, so
// it costs nothing. Findings: FINDINGS.md.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/session-totals/probe-clear-fork-totals.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { newEntryId } from "../../../src/core/ids.ts";
import {
  startAnsweringShim,
  toolUseStream,
} from "../../../tests/sdk/answering-shim.ts";
import { assertVersions, query } from "../../../tests/sdk/harness.ts";
import { scratchResumableSession } from "../../../tests/sdk/resumable-session.ts";
import {
  HAIKU,
  toolCall,
  toolResult,
  writeFixture,
} from "../../../tests/sdk/session-fixture.ts";
import { inputChannel } from "../../../tests/sdk/stamped-input.ts";

assertVersions();
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "session-totals-cwd-"));
// Set before a turn whose first main-loop request should call the Agent
// tool; every other request gets the shim's one-word reply.
let agentCallPending = false;
let streamingRequestCount = 0;
const shim = await startAnsweringShim((body) => {
  const request = body as { model?: string; stream?: boolean };
  if (request.stream !== true) return undefined;
  streamingRequestCount++;
  if (!agentCallPending) return undefined;
  agentCallPending = false;
  return toolUseStream(request.model ?? "unknown", "toolu_agent", "Agent", {
    description: "say ready",
    prompt: "Reply with the word ready.",
    subagent_type: "general-purpose",
  });
});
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
const env = {
  ...resumableSession.env,
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
};
const sessionDir = path.dirname(resumableSession.sessionFile);

/** Each session file's `cost-state` totals, keyed by the id's first 8
 *  characters. */
function costStatesByFile(): Record<string, unknown[]> {
  return Object.fromEntries(
    fs
      .readdirSync(sessionDir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => [
        name.slice(0, 8),
        fs
          .readFileSync(path.join(sessionDir, name), "utf8")
          .split("\n")
          .filter((line) => line.startsWith('{"type":"cost-state"'))
          .map(
            (line) =>
              (JSON.parse(line) as Record<string, unknown>).totalCostUSD,
          ),
      ]),
  );
}

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    uuid: newEntryId(),
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

/** Runs `prompts` as consecutive turns of one query, each pushed when the
 *  previous turn's result arrives, and logs every result. */
async function runTurns(
  label: string,
  prompts: readonly string[],
  options: { resume: string; forkSession?: boolean; resumeSessionAt?: string },
): Promise<void> {
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: { cwd, env, permissionMode: "dontAsk", ...options },
  });
  const remaining = [...prompts];
  channel.push(userMessage(remaining.shift()!));
  for await (const frame of liveQuery) {
    if (frame.type !== "result") continue;
    const result = frame as unknown as Record<string, unknown>;
    console.log(
      JSON.stringify({
        label,
        session: String(result.session_id).slice(0, 8),
        total_cost_usd: result.total_cost_usd,
        modelUsageCostUSD: Object.fromEntries(
          Object.entries(
            result.modelUsage as Record<string, { costUSD: number }>,
          ).map(([model, usage]) => [model, usage.costUSD]),
        ),
        streamingRequestCount,
        costStatesAtResult: costStatesByFile(),
      }),
    );
    const next = remaining.shift();
    if (next === undefined) channel.end();
    else channel.push(userMessage(next));
  }
  liveQuery.close();
  // close() ends the CLI process; give its exit handlers the file.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  console.log(
    JSON.stringify({ label, costStatesAfterClose: costStatesByFile() }),
  );
}

await runTurns(
  "turns-and-clear",
  [
    "Reply pong (1).",
    "Reply pong (2).",
    "/clear",
    "Reply pong (3).",
    "Reply pong (4).",
  ],
  { resume: resumableSession.sessionId },
);
await runTurns("fork", ["Reply pong (5)."], {
  resume: resumableSession.sessionId,
  forkSession: true,
});
await runTurns("resume-original", ["Reply pong (6)."], {
  resume: resumableSession.sessionId,
});
const firstReply = fs
  .readFileSync(resumableSession.sessionFile, "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => JSON.parse(line) as Record<string, unknown>)
  .filter((entry) => entry.type === "assistant")[1]!;
await runTurns("rewind-to-first-reply", ["Reply pong (7)."], {
  resume: resumableSession.sessionId,
  resumeSessionAt: firstReply.uuid as string,
});
agentCallPending = true;
await runTurns("sub-agent", ["Launch a sub-agent."], {
  resume: resumableSession.sessionId,
});
await shim.close?.();
process.exit(0);
