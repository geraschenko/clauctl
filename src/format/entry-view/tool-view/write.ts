// claude 2.1.280's Write rendering: success is "Wrote N lines to <path>"
// (the path cwd-relative, unlike the ~-abbreviated header) with the written
// content as a line-numbered preview hanging beneath it, truncated past the
// first 10 lines by a "… +N lines (ctrl+o to expand)" marker (every line
// when expanded); a collapsed error is a fixed message (the raw error text
// is in the generic expanded form). Formats captured
// in scripts/tui-parity/out/{readonly-fold,write-preview}.claude.txt.
// Colors approximate claude's: bold count and dim line numbers per the
// Edit view's conventions.

import { normalize, relative, resolve } from "node:path";
import type { FileWriteOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { WriteInput } from "./generated.ts";
import { abbreviatePath, stringArg } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import type { ToolView } from "./tool-view.ts";

/** The SDK's FileWriteOutput filePath/content, validated; undefined on any
 *  unexpected shape — the cast is Partial and the wire payload is
 *  untrusted. */
function writtenFile(
  structured: unknown,
): { filePath: string; lines: string[] } | undefined {
  const output = structured as Partial<FileWriteOutput> | null | undefined;
  const filePath: unknown = output?.filePath;
  const content: unknown = output?.content;
  if (typeof filePath !== "string" || typeof content !== "string") {
    return undefined;
  }
  // claude counts newline-terminated lines: a trailing newline adds no
  // empty row ("…line 40\n" is "Wrote 40 lines", write-preview capture).
  return { filePath, lines: content.replace(/\n$/, "").split("\n") };
}

/** Content lines claude previews before the "… +N lines" marker
 *  (write-preview capture: 10 of 40 shown). */
const PREVIEW_LINES = 10;

export const writeView: ToolView<WriteInput> = {
  header(args, context) {
    const path = stringArg(args, "file_path");
    return path === undefined ? {} : { arg: abbreviatePath(path, context.cwd) };
  },
  headerLink(args) {
    return stringArg(args, "file_path");
  },
  body(args, level, context, result) {
    if (result?.isError === true && level === "collapsed") {
      return [{ text: "Error writing file", kind: "result" }];
    }
    const written =
      result === undefined || result.isError
        ? undefined
        : writtenFile(result.toolUseResult);
    if (written === undefined) {
      return defaultToolView.body(args, level, context, result);
    }
    const count = written.lines.length;
    // The CLI records filePath as the call gave it (absolute, "fruit.txt",
    // "./lines.txt"); resolving against the cwd before relativizing
    // reproduces claude's display for all three (readonly-fold and
    // write-preview captures) — bare relative() would wrongly resolve a
    // relative one against process.cwd().
    const path =
      context.cwd === undefined
        ? normalize(written.filePath)
        : relative(context.cwd, resolve(context.cwd, written.filePath));
    const summary = `Wrote ${context.style.bold(String(count))} line${count === 1 ? "" : "s"} to ${path}`;
    // Number field sized by the full count, not the shown maximum (the two
    // coincide in the captures; full count matches claude's Edit sizing).
    const numberWidth = 1 + String(count).length;
    // TODO(presentation policy stage 2): collapsed becomes the summary only
    // once `tool:Write` defaults to expanded
    // (docs/specs/presentation-policy.md).
    const shown =
      level === "expanded"
        ? written.lines
        : written.lines.slice(0, PREVIEW_LINES);
    const preview = shown.map((text, index) =>
      `${context.style.dim(String(index + 1).padStart(numberWidth))} ${text}`.trimEnd(),
    );
    const hidden = count - shown.length;
    if (hidden > 0) {
      const marker = `… +${hidden} lines`;
      preview.push(
        context.style.dim(
          context.expandHint === undefined
            ? marker
            : `${marker} ${context.expandHint}`,
        ),
      );
    }
    return [
      { text: summary, kind: "result" },
      { text: preview.join("\n"), kind: "plain" },
    ];
  },
  foldLabel(count) {
    return `wrote ${count} file${count === 1 ? "" : "s"}`;
  },
};
