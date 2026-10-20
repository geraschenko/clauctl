// claude 2.1.211's Edit rendering, except that the header keeps the tool
// name, "Edit(path)", where claude shows "Update(path)"; summary
// "Added N lines, removed M lines" (singular/plural, zero parts omitted)
// with the line-numbered diff hanging beneath it — both driven by the
// structured result's structuredPatch (formats captured in scripts/tui-parity/out/
// edit.claude.txt and session-44a0b993.claude.txt).

import type { FileEditOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { Style } from "../../style.ts";
import type { EditInput } from "./generated.ts";
import { abbreviatePath, stringArg } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  renderOneLine,
  renderCoalesced,
  withHeader,
} from "./shared-renderings.ts";
import type { RenderToolResult } from "../../render-types.ts";
import type { ToolView, ToolPhrases } from "./tool-view.ts";
import type { ViewBlock } from "../view-rendering.ts";

interface PatchHunk {
  oldStart: number;
  newStart: number;
  /** Unified-diff lines: " ctx", "-old", "+new". */
  lines: string[];
}

/** The SDK's FileEditOutput structuredPatch, validated field by field;
 *  undefined on any unexpected shape — the cast is Partial and the wire
 *  payload is untrusted. */
function structuredPatchHunks(structured: unknown): PatchHunk[] | undefined {
  const patch = (structured as Partial<FileEditOutput> | null | undefined)
    ?.structuredPatch;
  if (!Array.isArray(patch)) {
    return undefined;
  }
  const hunks: PatchHunk[] = [];
  for (const hunk of patch) {
    const oldStart: unknown = hunk?.oldStart;
    const newStart: unknown = hunk?.newStart;
    const lines: unknown = hunk?.lines;
    if (
      typeof oldStart !== "number" ||
      typeof newStart !== "number" ||
      !Array.isArray(lines) ||
      lines.some((line) => typeof line !== "string")
    ) {
      return undefined;
    }
    hunks.push({ oldStart, newStart, lines: lines as string[] });
  }
  return hunks;
}

function structuredPatchCounts(hunks: PatchHunk[]): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) {
        added++;
      } else if (line.startsWith("-")) {
        removed++;
      }
    }
  }
  return { added, removed };
}

interface DiffRow {
  /** File-anchored: old-file number for removed lines, new-file for
   *  added and context lines. */
  number: number;
  gutter: "-" | "+" | " ";
  text: string;
}

/** One hunk's display rows: within a change run, `-` lines grouped
 *  before `+` lines (buffered adds flush at the next context line). */
function hunkRows(hunk: PatchHunk): DiffRow[] {
  const rows: DiffRow[] = [];
  let adds: DiffRow[] = [];
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  for (const line of hunk.lines) {
    const text = line.slice(1);
    if (line.startsWith("-")) {
      rows.push({ number: oldLine++, gutter: "-", text });
    } else if (line.startsWith("+")) {
      adds.push({ number: newLine++, gutter: "+", text });
    } else {
      rows.push(...adds);
      adds = [];
      rows.push({ number: newLine++, gutter: " ", text });
      oldLine++;
    }
  }
  rows.push(...adds);
  return rows;
}

/**
 * claude 2.1.211's diff layout: `<number> <gutter><content>` per row,
 * numbers right-aligned across the whole block to the widest number plus
 * one leading space; hunks separated by a grey `...` line; no length
 * truncation (claude's live-view truncation is out of scope). Colors
 * approximate claude's: dim numbers on context rows, whole change rows
 * red/green (claude's syntax highlighting and background bands are
 * ANSI-pass territory).
 */
function formatStructuredPatch(hunks: PatchHunk[], style: Style): string {
  const rowsPerHunk = hunks.map(hunkRows);
  const numberWidth =
    1 + String(Math.max(...rowsPerHunk.flat().map((row) => row.number))).length;
  const formatRow = (row: DiffRow): string => {
    const numberField = String(row.number).padStart(numberWidth);
    if (row.gutter === " ") {
      return style.dim(numberField) + `  ${row.text}`.trimEnd();
    }
    const line = `${numberField} ${row.gutter}${row.text}`.trimEnd();
    return row.gutter === "-" ? style.error(line) : style.success(line);
  };
  return rowsPerHunk
    .map((rows) => rows.map(formatRow).join("\n"))
    .join(`\n${style.grey("...")}\n`);
}

function countClause(verb: string, count: number, style: Style): string {
  return `${verb} ${style.bold(String(count))} line${count === 1 ? "" : "s"}`;
}

/** The hunks of a successful edit that changed lines, with their counts;
 *  undefined when there is nothing to show (pending, error, unreadable
 *  structured result, no change). */
function changedHunks(
  result: RenderToolResult | undefined,
):
  | { hunks: PatchHunk[]; counts: { added: number; removed: number } }
  | undefined {
  const hunks =
    result === undefined || result.isError
      ? undefined
      : structuredPatchHunks(result.toolUseResult);
  if (hunks === undefined) {
    return undefined;
  }
  const counts = structuredPatchCounts(hunks);
  return counts.added === 0 && counts.removed === 0
    ? undefined
    : { hunks, counts };
}

export const editView: ToolView<EditInput> = {
  render(args, level, context, result) {
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        result,
        editView.render(args, "collapsed", context, result),
        editPhrases,
      );
    }
    const path = stringArg(args, "file_path");
    const arg =
      path === undefined ? {} : { arg: abbreviatePath(path, context.cwd) };
    const changed = changedHunks(result);
    if (level === "one-line") {
      const rendering = renderOneLine(
        arg,
        result,
        editView.render(args, "collapsed", context, result),
      );
      return changed === undefined
        ? rendering
        : withHeader(rendering, {
            arg: `+${changed.counts.added} -${changed.counts.removed}`,
          });
    }
    if (changed === undefined) {
      return withHeader(
        defaultToolView.render(args, level, context, result),
        arg,
      );
    }
    const { added, removed } = changed.counts;
    const parts: string[] = [];
    if (added > 0) {
      parts.push(countClause("Added", added, context.style));
    }
    if (removed > 0) {
      parts.push(
        countClause(
          parts.length > 0 ? "removed" : "Removed",
          removed,
          context.style,
        ),
      );
    }
    const outcome: ViewBlock = { text: parts.join(", "), kind: "result" };
    // The diff is expanded only: collapsed is the outcome.
    const header = { ...arg, outcome: `+${added} -${removed}` };
    return level === "expanded"
      ? {
          level,
          header,
          body: [
            outcome,
            {
              text: formatStructuredPatch(changed.hunks, context.style),
              kind: "plain",
            },
          ],
        }
      : { level, header, body: [outcome], nextLevelShowsMore: true };
  },
  headerLink(args) {
    return stringArg(args, "file_path");
  },
};

const editPhrases: ToolPhrases = {
  settled: (count, style) =>
    `edited ${style.bold(String(count))} file${count === 1 ? "" : "s"}`,
  pending: (count, style) =>
    `editing ${style.bold(String(count))} file${count === 1 ? "" : "s"}`,
};
