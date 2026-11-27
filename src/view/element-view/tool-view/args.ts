/**
 * Shared helpers for the per-tool views. A separate module (not
 * tool-view.ts) so views need no runtime import from the registry that
 * imports them — only the erased `import type { ToolView }` — keeping
 * module evaluation order-independent.
 */

import { homedir } from "node:os";
import { normalize, relative, resolve, sep } from "node:path";
import { oneLine, truncateText } from "../../../core/generated/text.ts";
import { isRecord } from "../../../core/generated/util.ts";

/** Parent steps (`../`) a header path may take before it shows absolute. */
const MAX_HEADER_PATH_PARENT_STEPS = 2;

/** A file path as tool headers show it: relative to the cwd when that
 *  takes at most two `../` steps (`src/a.ts`, `../../b.ts`), else `~/…`
 *  under the home directory, else absolute. claude shows a path relative
 *  only inside the cwd: a decided divergence (docs/derisk/tui-parity/
 *  diff-catalog-2.1.332.html, header-path-display). A relative path
 *  resolves against the cwd first, so `./lines.txt` shows as `lines.txt`
 *  (write-preview capture); without a cwd a path shows as given,
 *  normalized. */
export function headerPath(path: string, cwd: string | undefined): string {
  if (cwd === undefined) {
    return normalize(path);
  }
  const absolutePath = resolve(cwd, path);
  const relativePath = relative(cwd, absolutePath);
  const segments = relativePath.split(sep);
  const firstNonParent = segments.findIndex((segment) => segment !== "..");
  const parentSteps = firstNonParent === -1 ? segments.length : firstNonParent;
  if (parentSteps > MAX_HEADER_PATH_PARENT_STEPS) {
    return homeAbbreviated(absolutePath, homedir());
  }
  return relativePath === "" ? "." : relativePath;
}

/** `absolutePath` with a leading home directory written `~`. */
function homeAbbreviated(absolutePath: string, home: string): string {
  return absolutePath === home || absolutePath.startsWith(`${home}${sep}`)
    ? `~${absolutePath.slice(home.length)}`
    : absolutePath;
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
