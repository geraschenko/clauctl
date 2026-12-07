#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { app } from "./app.ts";
import { runCliApp } from "./core/generated/cli.ts";
import { exitOnClosedStdout } from "./exit-on-closed-stdout.ts";

const entryPath = process.argv[1];
if (
  entryPath !== undefined &&
  realpathSync(entryPath) === fileURLToPath(import.meta.url)
) {
  exitOnClosedStdout(process);
  await runCliApp(app, process.argv.slice(2));
}
