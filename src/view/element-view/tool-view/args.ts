/**
 * Shared helpers for the per-tool views. A separate module (not
 * tool-view.ts) so views need no runtime import from the registry that
 * imports them — only the erased `import type { ToolView }` — keeping
 * module evaluation order-independent.
 */

import { homedir } from "node:os";
import { isAbsolute, normalize, resolve } from "node:path";
import { oneLine, truncateText } from "../../../core/generated/text.ts";
import { isRecord } from "../../../core/generated/util.ts";

/** Defensive string-field read: generated types describe the schema, but a
 *  wire payload can take any shape, and views must never crash on one. */
export function stringArg(args: unknown, key: string): string | undefined {
  if (typeof args !== "object" || args === null) {
    return undefined;
  }
  const value = (args as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/** claude's header-path display: cwd-relative inside the cwd, ~-abbreviated
 *  under the home directory, absolute otherwise. Relative paths are
 *  displayed normalized ("./lines.txt" → "lines.txt", write-preview
 *  capture); resolving them against the cwd funnels them through the same
 *  rules. */
export function abbreviatePath(path: string, cwd: string | undefined): string {
  if (!isAbsolute(path)) {
    if (cwd === undefined) {
      return normalize(path);
    }
    path = resolve(cwd, path);
  }
  if (cwd !== undefined && path.startsWith(`${cwd}/`)) {
    return path.slice(cwd.length + 1);
  }
  const home = homedir();
  if (path.startsWith(`${home}/`)) {
    return `~${path.slice(home.length)}`;
  }
  return path;
}

/** Argument keys that identify a call of a tool without a view, in display
 *  order. */
export const PREFERRED_ARG_KEYS = ["path", "file_path", "command", "pattern"];

/** The call's identifying arguments as text: its preferred keys as
 *  `key: value`, else its JSON. Untruncated; sinks truncate. */
export function identifyingArgs(args: unknown): string {
  if (typeof args === "string") {
    return args;
  }
  if (typeof args !== "object" || args === null) {
    return JSON.stringify(args) ?? String(args);
  }
  const record = args as Record<string, unknown>;
  const preferred = PREFERRED_ARG_KEYS.filter(
    (key) => record[key] !== undefined,
  ).map((key) => `${key}: ${String(record[key])}`);
  return preferred.length > 0
    ? preferred.join(", ")
    : (JSON.stringify(args) ?? "{}");
}

/** Whether the one-line header shows every argument verbatim (each a
 *  preferred key with a string value that `oneLine` leaves unchanged), so
 *  the args JSON would repeat it. */
export function identifyingArgsShowAll(args: unknown): boolean {
  return (
    isRecord(args) &&
    Object.entries(args).every(
      ([key, value]) =>
        PREFERRED_ARG_KEYS.includes(key) &&
        typeof value === "string" &&
        oneLine(value) === value,
    )
  );
}

/** `identifyingArgs` on one line, truncated to `maxChars`: the coalesced-run
 *  line's argument text. */
export function formatToolArguments(args: unknown, maxChars: number): string {
  return truncateText(oneLine(identifyingArgs(args)), maxChars);
}
