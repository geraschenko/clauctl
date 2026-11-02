// Round 1: what every hook output becomes. One session per hook.ts mode,
// driven through the common events (commonSessionScenario,
// tests/sdk/hook-events/scenarios.ts). FREE: answering shim.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/hook-events/probe.mjs [mode...]

import { assertVersions } from "../../../tests/sdk/harness.ts";
import { runHookScenario } from "../../../tests/sdk/hook-events/run.ts";
import { commonSessionScenario } from "../../../tests/sdk/hook-events/scenarios.ts";
import { writeRun } from "./session.mjs";

const MODES = ["additional-context", "stdout", "system-message", "exit2", "exit1"];

const { sdk } = assertVersions();
console.log(`SDK ${sdk}`);
const modes = process.argv.length > 2 ? process.argv.slice(2) : MODES;
for (const mode of modes) {
  writeRun(mode, await runHookScenario(commonSessionScenario(mode, mode)));
}
