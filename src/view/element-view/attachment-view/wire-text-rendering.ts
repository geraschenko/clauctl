/** The rendering every attachment view returns, given its summary. */

import type { ShownLevel } from "../expansion-level.ts";
import { collapsedOutputSummary } from "../tool-view/index.ts";
import type { ViewBlock, ViewRendering } from "../view-rendering.ts";

/** header: `<type>: <summary>` (`<type>` when the summary is empty), at
 *  every level. Body: collapsed, one ⤷ line (collapsedOutputSummary of the
 *  joined wire texts); expanded, the wire texts as a "result" block; empty
 *  when the CLI renders the attachment to nothing (`wireTexts` undefined).
 *  Coalesced: a clause naming the type (`2×token_usage` for two). */
export function wireTextRendering(
  type: string,
  summary: string,
  wireTexts: readonly string[] | undefined,
  level: ShownLevel,
): ViewRendering<string> {
  if (level === "coalesced") {
    return {
      level,
      coalescedClause: {
        kind: { kind: "attachment", type },
        pending: false,
        amount: 1,
        phrase: (count) =>
          count === undefined || count === 1 ? type : `${count}×${type}`,
      },
    };
  }
  const header = summary === "" ? type : `${type}: ${summary}`;
  const wireText = wireTexts?.join("\n") ?? "";
  if (level === "one-line") {
    return { level: "one-line", header, nextLevelShowsMore: wireText !== "" };
  }
  const body: ViewBlock[] =
    wireText === ""
      ? []
      : [
          {
            text:
              level === "collapsed"
                ? collapsedOutputSummary(wireText)
                : wireText,
            kind: "result",
          },
        ];
  return level === "expanded"
    ? { level, header, body }
    : {
        level,
        header,
        body,
        nextLevelShowsMore: body[0] !== undefined && body[0].text !== wireText,
      };
}
