// claude 2.1.337's Write rendering, except that success is "Wrote N lines"
// where claude's is "Wrote N lines to <path>": the header already names the
// file (and links it), so repeating it is clutter (a decided divergence,
// docs/derisk/tui-parity/diff-catalog-2.1.332.html, write-result-hyperlink).
// The written content is a line-numbered preview hanging beneath it when expanded
// (claude truncates its preview at 10 lines; expanded shows every line,
// collapsed none); a collapsed error is a fixed message (the raw error text
// is in the generic expanded form). Formats captured
// in scripts/tui-parity/out/{readonly-fold,write-preview}.claude.txt.
// Colors approximate claude's: bold count and dim line numbers per the
// Edit view's conventions.

import { stringField } from "../../../core/generated/util.ts";
import type { FileWriteOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { WriteInput } from "./generated.ts";
import { headerPath } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  renderOneLine,
  toolClause,
  withHeader,
  withOutcome,
} from "./shared-renderings.ts";
import type { ToolBlock, ToolLayoutView, ToolPhrases } from "./tool-view.ts";

/** The lines of the SDK's FileWriteOutput content, validated; undefined
 *  on any unexpected shape — the cast is Partial and the wire payload is
 *  untrusted. */
function writtenLines(structured: unknown): string[] | undefined {
  const output = structured as Partial<FileWriteOutput> | null | undefined;
  const content: unknown = output?.content;
  if (typeof content !== "string") {
    return undefined;
  }
  // claude counts newline-terminated lines: a trailing newline adds no
  // empty row ("…line 40\n" is "Wrote 40 lines", write-preview capture).
  return content.replace(/\n$/, "").split("\n");
}

export const writeView: ToolLayoutView<WriteInput> = {
  clause: (_args, toolName, result) =>
    toolClause(toolName, result, writePhrases),
  render(args, level, context, result) {
    const filePath = stringField(args, "file_path");
    const header =
      filePath === undefined
        ? {}
        : {
            arg: headerPath(filePath, context.cwd),
            link: { kind: "file" as const, path: filePath },
          };
    if (level === "one-line") {
      const rendering = renderOneLine(
        header,
        result,
        writeView.render(args, "collapsed", context, result),
      );
      const written =
        result === undefined || result.isError
          ? undefined
          : writtenLines(result.toolUseResult);
      // The result's own text repeats the whole path, which the header
      // already shows.
      return written === undefined
        ? rendering
        : withOutcome(
            rendering,
            `${written.length} line${written.length === 1 ? "" : "s"}`,
          );
    }
    if (result?.isError === true && level === "collapsed") {
      return {
        level,
        header,
        body: [{ text: "Error writing file", part: "result" }],
        nextLevelShowsMore: true,
      };
    }
    const lines =
      result === undefined || result.isError
        ? undefined
        : writtenLines(result.toolUseResult);
    if (lines === undefined) {
      return withHeader(
        defaultToolView.render(args, level, context, result),
        header,
      );
    }
    const count = lines.length;
    const summary = `Wrote ${context.style.bold(String(count))} line${count === 1 ? "" : "s"}`;
    // Number field sized like claude's Edit numbering.
    const numberWidth = 1 + String(count).length;
    const outcome: ToolBlock = { text: summary, part: "result" };
    if (level === "collapsed") {
      return { level, header, body: [outcome], nextLevelShowsMore: true };
    }
    const preview = lines.map((text, index) =>
      `${context.style.dim(String(index + 1).padStart(numberWidth))} ${text}`.trimEnd(),
    );
    return {
      level,
      header,
      body: [outcome, { text: preview.join("\n"), part: "resultHang" }],
    };
  },
};

const writePhrases: ToolPhrases = {
  settled: (count) => `wrote ${count} file${count === 1 ? "" : "s"}`,
  pending: (count) => `writing ${count} file${count === 1 ? "" : "s"}`,
};
