/** The rendering every attachment view returns, given its summary. */

import type { ShownLevel } from "../expansion-level.ts";
import { collapsedOutputSummary } from "../tool-view/index.ts";
import type { ViewRendering } from "../view-rendering.ts";

/** header: `<type>: <summary>` (`<type>` when the summary is empty), at
 *  every level. Body: collapsed, one ⤷ line (collapsedOutputSummary of the
 *  joined wire texts); expanded, the wire texts as a "result" block; empty
 *  when the CLI renders the attachment to nothing (`wireTexts` undefined).
 *  Declines coalesced with the one-line rendering. */
export function wireTextRendering(
  type: string,
  summary: string,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
): ViewRendering<string> {
  const header = summary === "" ? type : `${type}: ${summary}`;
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
