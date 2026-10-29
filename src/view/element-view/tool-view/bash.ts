// Bash rendering: the model's `description` as the header, the command
// beneath it (a decided divergence from claude, which shows the raw
// command wrapped to two lines — docs/specs/tui-rendering-parity.md);
// expanded, the full command moves from the header into the body, above
// the full output;
// results use the generic collapse rule, except that the CLI's
// empty-output sentinel displays as "(No output)" (claude 2.1.250, tools
// capture). Not in READ_ONLY_TOOLS, so Bash never folds — claude folds
// read-only-looking commands, we deliberately don't (spec-approved
// divergence).

import type { BashInput } from "./generated.ts";
import { stringArg } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  renderOneLine,
  renderCoalesced,
  withHeader,
} from "./shared-renderings.ts";
import type { ToolView, ToolPhrases } from "./tool-view.ts";
import { renderingBody, type ViewBlock } from "../view-rendering.ts";
import { countLines } from "../../../core/generated/text.ts";
import { toolResultContentText } from "../../element/index.ts";

/** The exact text the CLI's Bash tool stores as the tool_result of a
 *  command with no output. */
const EMPTY_OUTPUT_SENTINEL = "(Bash completed with no output)";

export const bashView: ToolView<BashInput> = {
  render(args, level, context, result) {
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        result,
        bashView.render(args, "collapsed", context, result),
        bashPhrases,
      );
    }
    const description = stringArg(args, "description");
    const command = stringArg(args, "command");
    const isEmptyOutput =
      result !== undefined &&
      !result.isError &&
      toolResultContentText(result.content).trim() === EMPTY_OUTPUT_SENTINEL;
    if (level === "one-line") {
      const rendering = renderOneLine(
        { description, arg: command },
        result,
        bashView.render(args, "collapsed", context, result),
      );
      return isEmptyOutput ? withHeader(rendering, { arg: "ok" }) : rendering;
    }
    const outputBlocks: readonly ViewBlock[] = isEmptyOutput
      ? [{ text: "(No output)", kind: "result" }]
      : result === undefined
        ? []
        : renderingBody(
            defaultToolView.render(undefined, level, context, result),
          );
    if (level === "collapsed") {
      return {
        level: "collapsed",
        header: { description, arg: command },
        body: outputBlocks,
        nextLevelShowsMore:
          command?.includes("\n") === true ||
          countLines(
            result === undefined
              ? ""
              : toolResultContentText(result.content).trim(),
          ) > 1,
      };
    }
    return {
      level: "expanded",
      header: description === undefined ? {} : { description },
      body: [
        ...(command === undefined
          ? []
          : [{ text: command, kind: "plain" as const }]),
        ...outputBlocks,
      ],
    };
  },
};

const bashPhrases: ToolPhrases = {
  settled: (count) => `ran ${count} command${count === 1 ? "" : "s"}`,
  pending: (count) => `running ${count} command${count === 1 ? "" : "s"}`,
};
