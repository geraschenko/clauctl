/** The view of an attachment type without its own, and the lines and
 *  clause every attachment view builds on. */

import { stringField } from "../../../core/generated/util.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";
import {
  blockTextLines,
  clipToWidth,
  withExpandHint,
} from "../../style/index.ts";
import type { LinesLevel } from "../expansion-level.ts";
import { collapsedOutputSummary } from "../tool-view/index.ts";
import type { CoalescedClause } from "../coalesced-clause.ts";
import type { PresentationContext } from "../presentation-context.ts";
import type { AttachmentView } from "./attachment-view.ts";

/** Summary: the first string among `text`, `content`, else the payload
 *  JSON. */
export const defaultAttachmentView: AttachmentView<unknown> = {
  clause: (_payload, type) => attachmentClause(type),
  render: (payload, wireTexts, level, context) =>
    wireTextLines(
      context.type,
      oneLinePrefix(
        stringField(payload, "text") ??
          stringField(payload, "content") ??
          JSON.stringify(payload) ??
          "",
        context.width,
      ),
      wireTexts,
      level,
      context,
    ),
};

/** A clause naming the type (`2×token_usage` for two). */
export function attachmentClause(type: string): CoalescedClause {
  return {
    kind: { kind: "attachment", type },
    pending: false,
    amount: 1,
    phrase: (count) =>
      count === undefined || count === 1 ? type : `${count}×${type}`,
  };
}

/** Grey lines. First, `<type>: <summary>` (`<type>` when the summary is
 *  empty) cut to the width, at every level. Under it, collapsed: one line
 *  (collapsedOutputSummary of the joined wire texts); expanded: the wire
 *  texts, wrapped; nothing when the CLI renders the attachment to nothing
 *  (`wireTexts` undefined). */
export function wireTextLines(
  type: string,
  summary: string,
  wireTexts: readonly string[] | undefined,
  level: LinesLevel,
  context: PresentationContext,
): readonly string[] {
  const { style } = context;
  const width = Math.max(1, context.width);
  const header = clipToWidth(
    summary === "" ? type : `${type}: ${summary}`,
    width,
  );
  const wireText = wireTexts?.join("\n") ?? "";
  const hint = (lines: readonly string[]): string[] =>
    withExpandHint(lines, context.expandHint, width, true);
  if (level === "one-line") {
    const line = style.grey(header);
    return [wireText === "" ? line : (hint([line])[0] ?? line)];
  }
  if (wireText === "") {
    return [style.grey(header)];
  }
  const shown =
    level === "collapsed" ? collapsedOutputSummary(wireText) : wireText;
  const lines = [
    header,
    ...blockTextLines(shown, width, level === "expanded" ? "wrap" : "truncate")
      .lines,
  ].map((line) => style.grey(line));
  return shown === wireText ? lines : hint(lines);
}
