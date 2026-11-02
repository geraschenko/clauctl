// Round 2: whether the events round 1 never fired fire under the SDK, each
// in a session set up for its trigger, answered in additional-context mode
// (TRIGGERS and UNFIRED, tests/sdk/hook-events/scenarios.ts). FREE:
// answering shim.
//
//   CLAUCTL_LIVE_CLI=1 node docs/derisk/hook-events/triggers.mjs [name...]

import { assertVersions } from "../../../tests/sdk/harness.ts";
import { runHookScenario } from "../../../tests/sdk/hook-events/run.ts";
import {
  TRIGGERS,
  triggerScenario,
  UNFIRED,
} from "../../../tests/sdk/hook-events/scenarios.ts";
import { writeRun } from "./session.mjs";

const scenarios = [
  ...Object.values(TRIGGERS).map((trigger) => ({
    ...triggerScenario(trigger, "additional-context"),
    name: trigger.name,
  })),
  ...Object.values(UNFIRED),
];

const { sdk } = assertVersions();
console.log(`SDK ${sdk}`);
const names = process.argv.slice(2);
for (const scenario of scenarios) {
  if (names.length > 0 && !names.includes(scenario.name)) continue;
  writeRun(scenario.name, await runHookScenario(scenario));
}
