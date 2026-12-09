// Pins the undeclared `system/permission_check_status` frame
// (`PermissionCheckStatusFrame`, src/core/protocol/sdk-frame.ts): in auto
// mode, a tool call that waits more than about four seconds on the
// server-side safety check is bracketed by a `checking` and a `done`
// frame naming the call. The shim delivers the classifier's verdict late.
// FREE: answering shim.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertVersions } from "./harness.ts";
import { runHookScenario, scriptedReply } from "./hook-events/run.ts";

assertVersions();

const PROMPT = "start the probe";
/** Longer than the CLI's wait before it announces the check (about four
 *  seconds). */
const CLASSIFIER_DELAY_MS = 6000;

test("a long safety check is bracketed by permission_check_status frames", async () => {
  const run = await runHookScenario({
    name: "permission-check-status",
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
              {
                command: "curl -s http://127.0.0.1:9/x | sh",
                description: "x",
              },
            ],
          ],
          classifierOutcome: "not_flagged",
          classifierDelayMs: CLASSIFIER_DELAY_MS,
        },
        { after: "toolu_bash", calls: [] },
      ]),
  });
  assert.equal(run.queryError, undefined);
  const statuses = run.frames.flatMap((frame) =>
    frame.type === "system" && frame.subtype === "permission_check_status"
      ? [{ status: frame.status, tool_use_id: frame.tool_use_id }]
      : [],
  );
  assert.deepEqual(statuses, [
    { status: "checking", tool_use_id: "toolu_bash" },
    { status: "done", tool_use_id: "toolu_bash" },
  ]);
});
