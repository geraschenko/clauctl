// Copies of the real OAuth credentials in isolated CLAUDE_CONFIG_DIRs
// live only as long as the process that wrote them: each is deleted when
// the process ends, by any path (normal exit, process.exit(), an uncaught
// error, SIGINT/SIGTERM/SIGHUP). Shared by tests/sdk/harness.ts and the
// capture scripts (scripts/tui-parity, scripts/claude-tools,
// docs/derisk/permission-prompt). Importing it runs no CLI, so it has no
// live gate.

import fs from "node:fs";

const credentialCopies = new Set<string>();

function removeCredentialCopies(): void {
  for (const copy of credentialCopies) fs.rmSync(copy, { force: true });
  credentialCopies.clear();
}

// "exit" covers normal exit, process.exit() and an uncaught error, but not a
// signal's default action, so each signal deletes the copies and re-raises
// itself; `once` has removed the listener by then, so the default applies.
process.on("exit", removeCredentialCopies);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    removeCredentialCopies();
    process.kill(process.pid, signal);
  });
}

/** Writes `credentials` as JSON to `copyPath`, readable only by the
 *  owner, and deletes it when the process ends. */
export function writeCredentialCopy(
  copyPath: string,
  credentials: unknown,
): void {
  credentialCopies.add(copyPath);
  // A mode applies only to a new file, so an earlier copy is removed first.
  fs.rmSync(copyPath, { force: true });
  fs.writeFileSync(copyPath, JSON.stringify(credentials), { mode: 0o600 });
}
