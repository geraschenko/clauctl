// DO NOT MODIFY — generated from pictl by scripts/sync-from-pictl.mjs.
// The canonical copy lives in pictl; edit it there and re-run the script.

/** Small shared helpers. Keep this file free of clauctl-specific imports. */

import { access } from "node:fs/promises";

/** An error that chooses the process exit code (app.ts determineExitCode);
 *  any other error exits 1. */
export abstract class ExitCodeError extends Error {
  abstract readonly exitCode: number;
}

/** Bad command-line arguments: exit 2 (shell usage-error convention). */
export class UsageError extends ExitCodeError {
  readonly exitCode = 2;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Defensive string-field read of an untrusted payload. */
export function stringField(payload: unknown, key: string): string | undefined {
  const value = isRecord(payload) ? payload[key] : undefined;
  return typeof value === "string" ? value : undefined;
}

/** Defensive number-field read of an untrusted payload. */
export function numberField(payload: unknown, key: string): number | undefined {
  const value = isRecord(payload) ? payload[key] : undefined;
  return typeof value === "number" ? value : undefined;
}

/** Defensive string-list read of an untrusted payload: non-string items are
 *  dropped, anything but an array reads as empty. */
export function stringList(payload: unknown, key: string): string[] {
  const value = isRecord(payload) ? payload[key] : undefined;
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function oneOf<T extends string>(
  value: string,
  allowed: readonly T[],
  what: string,
): T {
  if ((allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new UsageError(
    `${what} must be one of: ${allowed.join(", ")} (got '${value}')`,
  );
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Split argv at the first `--` into our own args and pass-through args. */
export function splitAtDoubleDash(argv: string[]): {
  ownArgs: string[];
  passthroughArgs: string[];
} {
  const separatorIndex = argv.indexOf("--");
  return separatorIndex === -1
    ? { ownArgs: argv, passthroughArgs: [] }
    : {
        ownArgs: argv.slice(0, separatorIndex),
        passthroughArgs: argv.slice(separatorIndex + 1),
      };
}
