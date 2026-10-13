// Bash rendering: the model's `description` as the header, the command
// beneath it (a decided divergence from claude, which shows the raw
// command wrapped to two lines — docs/specs/tui-rendering-parity.md);
// results use the generic collapse rule, except that the CLI's
// empty-output sentinel displays as "(No output)" (claude 2.1.250, tools
// capture). Not in READ_ONLY_TOOLS, so Bash never folds — claude folds
// read-only-looking commands, we deliberately don't (spec-approved
// divergence).

import type { BashInput } from "./generated.ts";
import { stringArg } from "./args.ts";
import { summarizedBody } from "./default-tool-view.ts";
import type { ToolView } from "./tool-view.ts";

/** The exact text the CLI's Bash tool stores as the tool_result of a
 *  command with no output. */
const EMPTY_OUTPUT_SENTINEL = "(Bash completed with no output)";

export const bashView: ToolView<BashInput> = {
  header(args) {
    return {
      description: stringArg(args, "description"),
      arg: stringArg(args, "command"),
    };
  },
  body(args, level, context, result) {
    const isEmptyOutput =
      result !== undefined &&
      !result.isError &&
      result.content.trim() === EMPTY_OUTPUT_SENTINEL;
    // TDC: I don't want the default jsonified args for Bash. I want the full command (properly formatted with newlines) then the full output. If the body is expanded, I don't want the command in the header, because it's already in the body. I think this means header needs a level argument.
    return summarizedBody(
      isEmptyOutput ? "(No output)" : undefined,
      args,
      level,
      context,
      result,
    );
  },
  foldLabel(count) {
    return `ran ${count} command${count === 1 ? "" : "s"}`;
  },
};
