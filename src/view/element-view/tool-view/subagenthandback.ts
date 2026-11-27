// SubagentHandback: a subagent's final report to its caller. claude
// 2.1.332 draws no row for the call (its renderToolUseMessage returns
// null; docs/derisk/tool-roster/FINDINGS.md, "Tools only subagents get"),
// so this look is ours: the tool's name as the header, without an arg;
// the report as markdown call detail, its first COLLAPSED_TEXT_LINES
// source lines collapsed and all of it expanded; then the result
// ("Report delivered to your caller.") as the default view shows it.

import { stringField } from "../../../core/generated/util.ts";
import { collapsedText } from "../text-view.ts";
import { defaultToolView } from "./default-tool-view.ts";
import type { SubagentHandbackInput } from "./generated.ts";
import {
  layoutBody,
  renderOneLine,
  toolClause,
  usedToolPhrases,
} from "./shared-renderings.ts";
import type { ToolBlock, ToolLayoutView } from "./tool-view.ts";

export const subagentHandbackView: ToolLayoutView<SubagentHandbackInput> = {
  clause: (_args, toolName, result) =>
    toolClause(toolName, result, usedToolPhrases(toolName)),
  render(args, level, context, result) {
    if (level === "one-line") {
      return renderOneLine(
        {},
        result,
        subagentHandbackView.render(args, "collapsed", context, result),
      );
    }
    const message = (stringField(args, "message") ?? "").trim();
    const shownMessage = collapsedText(message, level);
    const report: ToolBlock[] =
      shownMessage === ""
        ? []
        : [{ text: shownMessage, part: "call", isMarkdown: true }];
    const renderedResult =
      result === undefined
        ? undefined
        : defaultToolView.render(undefined, level, context, result);
    const body = [
      ...report,
      ...(renderedResult === undefined ? [] : layoutBody(renderedResult)),
    ];
    return level === "collapsed"
      ? {
          level,
          header: {},
          body,
          nextLevelShowsMore:
            shownMessage !== message ||
            (renderedResult?.level === "collapsed" &&
              renderedResult.nextLevelShowsMore),
        }
      : { level, header: {}, body };
  },
};
