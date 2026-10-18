/** The block view of a user turn's parts (`UserTurnPart`). */

import { oneLinePrefix } from "../../core/generated/text.ts";
import type { UserTurnPart } from "../sdk-render.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { commandLine, outputText } from "./part-text.ts";
import { plainTextView } from "./text-view.ts";
import { collapsedOutputSummary } from "./tool-view/index.ts";
import type { TextRendering, TextViewContext } from "./view-rendering.ts";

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
    return { header: line, body: [], nextLevelShowsMore: false };
  }
  const output = outputText(part) ?? "";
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
