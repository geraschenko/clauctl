/** The block view of an attachment entry's payload. */

import { attachmentViewFor } from "./attachment-view-for.ts";
import type { ShownLevel } from "../expansion-level.ts";
import { collapsedOutputSummary } from "../tool-view/index.ts";
import type { TextRendering, TextViewContext } from "../view-rendering.ts";

/** header: `<type>: <view header>` (`<type>` when the view's header is
 *  empty), at every level. Body: collapsed, one ⤷ line
 *  (collapsedOutputSummary of the joined wire texts); expanded, the wire
 *  texts as a "result" block; empty when the CLI renders the attachment to
 *  nothing (`wireTexts` undefined). Declines coalesced with the one-line
 *  rendering (which attachments coalesce: presentation policy stage 3). */
export function attachmentRendering(
  type: string,
  payload: unknown,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
  context: TextViewContext,
): TextRendering {
  const viewHeader = attachmentViewFor(type).header(payload, context.maxChars);
  const header = viewHeader === "" ? type : `${type}: ${viewHeader}`;
  const wireText = wireTexts?.join("\n") ?? "";
  if (level === "one-line" || level === "coalesced" || wireText === "") {
    return { header, body: [], nextLevelShowsMore: wireText !== "" };
  }
  const shown =
    level === "collapsed" ? collapsedOutputSummary(wireText) : wireText;
  return {
    header,
    body: [{ text: shown, kind: "result" }],
    nextLevelShowsMore: shown !== wireText,
  };
}
