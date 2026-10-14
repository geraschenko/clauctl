/** The block view of a user turn's parts (`UserTurnView`). */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { UserTurnView } from "../sdk-render.ts";
import type { ElementKind } from "./element-kind.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { textRendering } from "./text-view.ts";
import { collapsedOutputSummary } from "./tool-view/index.ts";
import type { TextRendering, TextViewContext } from "./view-rendering.ts";

/** The text an output view shows; undefined for other views and when there
 *  is none (empty bash stdout and stderr). */
export function outputText(view: UserTurnView): string | undefined {
  switch (view.kind) {
    case "commandOutput":
      return view.text;
    case "bashOutput": {
      const parts = [view.stdout, view.stderr].filter(
        (part) => part.trim() !== "",
      );
      return parts.length > 0 ? parts.join("\n") : undefined;
    }
    default:
      return undefined;
  }
}

/** The one line naming a command view: `/name args` or `! cmd`. */
function commandLine(view: UserTurnView): string | undefined {
  switch (view.kind) {
    case "slashCommand":
      return view.args === "" ? view.command : `${view.command} ${view.args}`;
    case "bashInput":
      return `! ${view.command}`;
    default:
      return undefined;
  }
}

/** A user's words (prompt, contextTag) are a prompt; the rest is a
 *  command or its output. */
export function userTurnElementKind(view: UserTurnView): ElementKind {
  return view.kind === "prompt" || view.kind === "contextTag"
    ? { kind: "prompt" }
    : { kind: "command" };
}

/** prompt, contextTag: textRendering(…, "plain"). slashCommand, bashInput:
 *  header only (`/name args`, `! cmd`) at every level. commandOutput,
 *  bashOutput: a "result" block — collapsedOutputSummary at collapsed, the
 *  full output at expanded. Declines coalesced with the one-line
 *  rendering. */
export function userTurnRendering(
  view: UserTurnView,
  level: ShownLevel,
  context: TextViewContext,
): TextRendering {
  if (view.kind === "prompt" || view.kind === "contextTag") {
    return textRendering(view.text, "plain", level, context);
  }
  const line = commandLine(view);
  if (line !== undefined) {
    return { header: line, body: [], nextLevelShowsMore: false };
  }
  const output = outputText(view) ?? "";
  const summary = collapsedOutputSummary(output);
  if (level === "one-line" || level === "coalesced") {
    return {
      header: oneLinePrefix(summary, context.maxChars),
      body: [],
      nextLevelShowsMore: output !== "",
    };
  }
  const shown = level === "collapsed" ? summary : output;
  return {
    header: undefined,
    body: output === "" ? [] : [{ text: shown, kind: "result" }],
    nextLevelShowsMore: shown !== output,
  };
}
