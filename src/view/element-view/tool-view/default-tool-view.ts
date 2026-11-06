/** The rendering of a tool without a specific view; the specific views
 *  delegate to it for what they don't render themselves. */

import { countLines } from "../../../core/generated/text.ts";
import { isRecord } from "../../../core/generated/util.ts";
import { identifyingArgs, identifyingArgsShowAll } from "./args.ts";
import {
  collapsedOutputSummary,
  renderCoalesced,
  renderOneLine,
  usedToolPhrases,
} from "./shared-renderings.ts";
import type { ToolHeader, ToolLayoutView } from "./tool-view.ts";
import { toolResultContentText } from "../../element/index.ts";

function genericCallHeader(args: unknown): ToolHeader {
  // undefined: a result whose call is unknown.
  return args === undefined ||
    (isRecord(args) && Object.keys(args).length === 0)
    ? {}
    : { arg: identifyingArgs(args) };
}

export const defaultToolView: ToolLayoutView<unknown> = {
  render(args, level, context, result) {
    const header = genericCallHeader(args);
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        result,
        defaultToolView.render(args, "collapsed", context, result),
        usedToolPhrases(context.toolName),
      );
    }
    if (level === "one-line") {
      return renderOneLine(
        header,
        result,
        defaultToolView.render(args, "collapsed", context, result),
      );
    }
    const argsJson =
      header.arg === undefined || identifyingArgsShowAll(args)
        ? undefined
        : JSON.stringify(args, null, 2);
    const content =
      result === undefined
        ? undefined
        : toolResultContentText(result.content).trim();
    if (level === "expanded") {
      return {
        level: "expanded",
        header,
        body: [
          ...(argsJson === undefined
            ? []
            : [{ text: argsJson, part: "call" as const }]),
          ...(content === undefined || content === ""
            ? []
            : [{ text: content, part: "result" as const }]),
        ],
      };
    }
    const contentLineCount = countLines(content ?? "");
    const text =
      result === undefined || content === undefined
        ? undefined
        : result.isError
          ? (content.split("\n")[0] ?? "")
          : collapsedOutputSummary(content);
    return {
      level: "collapsed",
      header,
      body: text === undefined ? [] : [{ text, part: "result" }],
      nextLevelShowsMore: argsJson !== undefined || contentLineCount > 1,
    };
  },
};
