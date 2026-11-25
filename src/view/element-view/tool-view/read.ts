// claude 2.1.211's Read rendering: "Read N lines" from the structured
// result's file.numLines, expanded followed by the file contents (the
// result text); Read is in READ_ONLY_TOOLS, so Reads fold into
// "Thought for Ns, read 2 files" lines. The header path carries the
// requested line range (a decided divergence from claude, which shows the
// bare path — docs/specs/tui-rendering-parity.md).

import { numberField, stringField } from "../../../core/generated/util.ts";
import type { FileReadOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { ReadInput } from "./generated.ts";
import { abbreviatePath } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import { renderOneLine, toolClause, withHeader } from "./shared-renderings.ts";
import type { ToolLayoutView, ToolPhrases } from "./tool-view.ts";
import { toolResultContentText } from "../../element/index.ts";

/** `:<offset>-<offset+limit-1>` (1-based, inclusive end), `:<offset>-`
 *  without a limit, `:1-<limit>` without an offset, "" with neither. */
function lineRangeSuffix(args: unknown): string {
  const offset = numberField(args, "offset");
  const limit = numberField(args, "limit");
  if (offset === undefined && limit === undefined) {
    return "";
  }
  const start = offset ?? 1;
  return limit === undefined ? `:${start}-` : `:${start}-${start + limit - 1}`;
}

/** numLines from the SDK's FileReadOutput (its "text" variant). The cast is
 *  Partial and the fields read are runtime-checked — the wire payload is
 *  untrusted. */
function readLineCount(structured: unknown): number | undefined {
  const output = structured as
    Partial<Extract<FileReadOutput, { type: "text" }>> | null | undefined;
  if (output?.type !== "text") {
    return undefined;
  }
  const numLines = output.file?.numLines;
  return typeof numLines === "number" ? numLines : undefined;
}

export const readView: ToolLayoutView<ReadInput> = {
  clause: (_args, toolName, result) =>
    toolClause(toolName, result, readPhrases),
  render(args, level, context, result) {
    const path = stringField(args, "file_path");
    const header =
      path === undefined
        ? {}
        : {
            arg: `${abbreviatePath(path, context.cwd)}${lineRangeSuffix(args)}`,
          };
    if (level === "one-line") {
      return renderOneLine(
        header,
        result,
        readView.render(args, "collapsed", context, result),
      );
    }
    const count =
      result === undefined || result.isError
        ? undefined
        : readLineCount(result.toolUseResult);
    if (result === undefined || count === undefined) {
      return withHeader(
        defaultToolView.render(args, level, context, result),
        header,
      );
    }
    const summary = {
      text: `Read ${context.style.bold(String(count))} line${count === 1 ? "" : "s"}`,
      part: "result" as const,
    };
    const contents = toolResultContentText(result.content).trim();
    return level === "collapsed"
      ? {
          level: "collapsed",
          header,
          body: [summary],
          nextLevelShowsMore: contents !== "",
        }
      : {
          level: "expanded",
          header,
          body:
            contents === ""
              ? [summary]
              : [summary, { text: contents, part: "result" }],
        };
  },
  link(args) {
    return stringField(args, "file_path");
  },
};

const readPhrases: ToolPhrases = {
  settled: (count, style) =>
    `read ${style.bold(String(count))} file${count === 1 ? "" : "s"}`,
  pending: (count, style) =>
    `reading ${style.bold(String(count))} file${count === 1 ? "" : "s"}`,
};
