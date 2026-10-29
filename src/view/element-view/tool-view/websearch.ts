// claude 2.1.250's WebSearch rendering: header `Web Search("query")` (the
// query quoted) and collapsed summary "Did 1 search in 4s" from the
// structured result's searchCount and durationSeconds (format captured in
// scripts/tui-parity/out/web-search.claude.txt; the one attested duration,
// 3.96s → "4s", pins rounding over floor). Deliberately not in
// READ_ONLY_TOOLS — see that set's doc comment.

import type { WebSearchOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { WebSearchInput } from "./generated.ts";
import { stringArg } from "./args.ts";
import { isRecord } from "../../../core/generated/util.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  renderOneLine,
  renderCoalesced,
  usedToolPhrases,
} from "./shared-renderings.ts";
import type { ToolView } from "./tool-view.ts";
import { renderingBody, type ViewBlock } from "../view-rendering.ts";
import { toolResultContentText } from "../../element/index.ts";

/** The structured result's `results` as text blocks: each link list one
 *  `title — url` line per hit, each commentary string as is; undefined
 *  when `results` is not an array. Elements of neither shape are skipped.
 *  The shape is the SDK's `WebSearchOutput`, kept in sync by tsc against
 *  the installed SDK (Q17 of
 *  docs/specs/presentation-policy/stage-1.5-level-aware-views.md). */
function resultBlocks(
  structured: Partial<WebSearchOutput> | null | undefined,
): ViewBlock[] | undefined {
  const results: unknown = structured?.results;
  if (!Array.isArray(results)) {
    return undefined;
  }
  return results.flatMap((element: unknown): ViewBlock[] => {
    if (typeof element === "string") {
      return element.trim() === ""
        ? []
        : [{ text: element.trim(), kind: "result" }];
    }
    if (!isRecord(element) || !Array.isArray(element.content)) {
      return [];
    }
    const lines = element.content.flatMap((hit: unknown) => {
      const title =
        isRecord(hit) && typeof hit.title === "string" ? hit.title : undefined;
      const url =
        isRecord(hit) && typeof hit.url === "string" ? hit.url : undefined;
      const line = [title, url]
        .filter((part) => part !== undefined)
        .join(" — ");
      return line === "" ? [] : [line];
    });
    return lines.length === 0
      ? []
      : [{ text: lines.join("\n"), kind: "result" }];
  });
}

export const webSearchView: ToolView<WebSearchInput> = {
  render(args, level, context, result) {
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        result,
        webSearchView.render(args, "collapsed", context, result),
        usedToolPhrases(context.toolName),
      );
    }
    const query = stringArg(args, "query");
    const header =
      query === undefined
        ? { name: "Web Search" }
        : { name: "Web Search", arg: `"${query}"` };
    if (level === "one-line") {
      return renderOneLine(
        header,
        result,
        webSearchView.render(args, "collapsed", context, result),
      );
    }
    const structured =
      result === undefined || result.isError
        ? undefined
        : (result.toolUseResult as Partial<WebSearchOutput> | null | undefined);
    const duration = structured?.durationSeconds;
    const count = structured?.searchCount;
    const summary: ViewBlock[] =
      typeof duration !== "number" || typeof count !== "number"
        ? []
        : [
            {
              text: `Did ${count} search${count === 1 ? "" : "es"} in ${Math.round(duration)}s`,
              kind: "result",
            },
          ];
    const genericRendering =
      result === undefined
        ? undefined
        : defaultToolView.render(undefined, level, context, result);
    const genericBody =
      genericRendering === undefined ? [] : renderingBody(genericRendering);
    const linkAndCommentaryBlocks = resultBlocks(structured);
    if (level === "collapsed") {
      return summary.length === 0
        ? {
            level,
            header,
            body: genericBody,
            nextLevelShowsMore:
              (genericRendering?.level === "collapsed" &&
                genericRendering.nextLevelShowsMore) ||
              (linkAndCommentaryBlocks?.length ?? 0) > 0,
          }
        : {
            level,
            header,
            body: summary,
            nextLevelShowsMore:
              linkAndCommentaryBlocks === undefined
                ? result === undefined ||
                  toolResultContentText(result.content).trim() !== ""
                : linkAndCommentaryBlocks.length > 0,
          };
    }
    return {
      level,
      header,
      body: [...summary, ...(linkAndCommentaryBlocks ?? genericBody)],
    };
  },
};
