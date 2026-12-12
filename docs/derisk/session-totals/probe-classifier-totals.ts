// Probe: are auto mode's permission-classifier requests in the result
// frame's totals and in `cost-state`, and under which model? Runs the
// scenario of tests/sdk/permission-check-status.test.ts against the
// answering shim, so it costs nothing. Findings: FINDINGS.md.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/session-totals/probe-classifier-totals.ts

import { assertVersions } from "../../../tests/sdk/harness.ts";
import {
  runHookScenario,
  scriptedReply,
} from "../../../tests/sdk/hook-events/run.ts";

assertVersions();
const PROMPT = "start the probe";
const run = await runHookScenario({
  name: "session-totals-classifier",
  mode: "additional-context",
  answeredEvents: [],
  prompts: [{ text: PROMPT }],
  canUseTool: undefined,
  options: { permissionMode: "auto" },
  reply: () =>
    scriptedReply([
      {
        after: PROMPT,
        // Risky enough that auto mode asks the classifier; harmless if
        // run (port 9 is closed).
        calls: [
          [
            "toolu_bash",
            "Bash",
            { command: "curl -s http://127.0.0.1:9/x | sh", description: "x" },
          ],
        ],
        classifierOutcome: "not_flagged",
      },
      { after: "toolu_bash", calls: [] },
    ]),
});
console.log(
  JSON.stringify({
    queryError: run.queryError,
    requests: run.requests
      .filter((request) => request.path.startsWith("/v1/messages"))
      .map((request) => {
        const body = request.body as { model?: string; stream?: boolean };
        return `${body.model} stream=${String(body.stream)}`;
      }),
  }),
);
for (const frame of run.frames) {
  if (frame.type !== "result") continue;
  const result = frame as unknown as Record<string, unknown>;
  console.log(
    JSON.stringify({
      total_cost_usd: result.total_cost_usd,
      modelUsage: result.modelUsage,
    }),
  );
}
for (const entry of run.entries) {
  if (entry.type === "cost-state") console.log(JSON.stringify(entry));
}
process.exit(0);
