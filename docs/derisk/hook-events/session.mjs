// Writes a HookRun (tests/sdk/hook-events/run.ts) to runs/<name>/, one
// JSON file per field, and prints how its prompts ended.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EXP_DIR = dirname(fileURLToPath(import.meta.url));

export function writeRun(name, run) {
  const runDir = join(EXP_DIR, "runs", name);
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(runDir, { recursive: true });
  for (const [field, value] of Object.entries(run)) {
    writeFileSync(
      join(runDir, `${field}.json`),
      JSON.stringify(value ?? null, null, 2),
    );
  }
  console.log(
    JSON.stringify({
      name,
      sessionId: run.sessionId,
      promptOutcomes: run.promptOutcomes,
      sessionError: run.sessionError,
      requests: run.requests.length,
    }),
  );
}
