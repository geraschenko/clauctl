/** The block view of a user turn's parts (`UserTurnPart`). */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { UserTurnPart } from "../element/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { commandLine, outputText } from "./part-text.ts";
import { plainTextView } from "./text-view.ts";
import { collapsedOutputSummary } from "./tool-view/index.ts";
import type {
  TextRendering,
  TextViewContext,
  ViewBlock,
} from "./view-rendering.ts";

/** prompt, contextTag: plainTextView. slashCommand, bashInput:
 *  header only (`/name args`, `! cmd`) at every level. commandOutput,
 *  bashOutput: a "result" block — collapsedOutputSummary at collapsed, the
 *  full output at expanded. Declines coalesced with the one-line
 *  rendering. */
export interface UserTurnPartView {
  render(
    part: UserTurnPart,
    level: ShownLevel,
    context: TextViewContext,
  ): TextRendering;
}

export const userTurnPartView: UserTurnPartView = { render };

function render(
  part: UserTurnPart,
  level: ShownLevel,
  context: TextViewContext,
): TextRendering {
  if (part.kind === "prompt" || part.kind === "contextTag") {
    return plainTextView.render(part.text, level, context);
  }
  const line = commandLine(part);
  if (line !== undefined) {
    return level === "one-line" || level === "coalesced"
      ? { level: "one-line", header: line, nextLevelShowsMore: false }
      : level === "expanded"
        ? { level, header: line, body: [] }
        : { level, header: line, body: [], nextLevelShowsMore: false };
  }
  const output = outputText(part) ?? "";
  const summary = collapsedOutputSummary(output);
  if (level === "one-line" || level === "coalesced") {
    return {
      level: "one-line",
      header: oneLinePrefix(summary, context.maxChars),
      nextLevelShowsMore: output !== "",
    };
  }
  const shown = level === "collapsed" ? summary : output;
  const body: ViewBlock[] =
    output === "" ? [] : [{ text: shown, kind: "result" }];
  return level === "expanded"
    ? { level, header: undefined, body }
    : { level, header: undefined, body, nextLevelShowsMore: shown !== output };
}
