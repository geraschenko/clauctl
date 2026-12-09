// claude 2.1.337's WebFetch rendering: header `Fetch(url)`, expanded
// `Fetch(url: "…", prompt: "…", offset: N)`; result summary
// `Received <size> (<code> <codeText>)` from the structured result, the
// size bold and in claude's units (`577 bytes`, `1.5KB`, `2MB`), with the
// fetched page's processed text beneath it when expanded. Format captured
// in scripts/tui-parity/out/web-fetch.claude.txt; the expanded form and the
// size units come from the 2.1.332 binary's WebFetch renderer. The URL is
// an OSC 8 link, which claude's header is not (a decided divergence,
// docs/derisk/tui-parity/diff-catalog-2.1.332.html, webfetch-header-link).
// WebFetch is in READ_ONLY_TOOLS, so by default its calls fold into
// "used WebFetch 1 time" clauses; this view shows them a level up.

import type { WebFetchOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import { numberField, stringField } from "../../../core/generated/util.ts";
import type { Style } from "../../style/index.ts";
import { toolResultContentText } from "../../element/index.ts";
import { defaultToolView } from "./default-tool-view.ts";
import type { WebFetchInput } from "./generated.ts";
import {
  layoutBody,
  renderOneLine,
  toolClause,
  usedToolPhrases,
} from "./shared-renderings.ts";
import type { ToolBlock, ToolHeader, ToolLayoutView } from "./tool-view.ts";

/** claude's byte count: `N bytes` below 1 KiB, else KB/MB/GB to one
 *  decimal with a trailing `.0` dropped. */
export function fetchedSize(bytes: number): string {
  const units = ["KB", "MB", "GB"] as const;
  let value = bytes / 1024;
  if (value < 1) {
    return `${bytes} bytes`;
  }
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1).replace(/\.0$/, "")}${units[unit]}`;
}

/** The `Received …` summary from the SDK's WebFetchOutput; undefined
 *  without a numeric `bytes`. The status is omitted unless both its parts
 *  are present — the cast is Partial and the wire payload is untrusted. */
function receivedSummary(
  output: Partial<WebFetchOutput> | null | undefined,
  style: Style,
): string | undefined {
  const bytes: unknown = output?.bytes;
  if (typeof bytes !== "number") {
    return undefined;
  }
  const code: unknown = output?.code;
  const codeText: unknown = output?.codeText;
  const status =
    typeof code === "number" && typeof codeText === "string"
      ? ` (${code} ${codeText})`
      : "";
  return `Received ${style.bold(fetchedSize(bytes))}${status}`;
}

/** The header: the bare URL below expanded, claude's verbose
 *  `url: "…", prompt: "…"` at expanded. */
function fetchHeader(args: unknown, expanded: boolean): ToolHeader {
  const url = stringField(args, "url");
  if (url === undefined) {
    return { name: "Fetch" };
  }
  const link = { kind: "web" as const, url };
  if (!expanded) {
    return { name: "Fetch", arg: url, link };
  }
  const prompt = stringField(args, "prompt");
  const offset = numberField(args, "offset");
  const arg = [
    `url: "${url}"`,
    ...(prompt ? [`prompt: "${prompt}"`] : []),
    ...(offset ? [`offset: ${offset}`] : []),
  ].join(", ");
  return { name: "Fetch", arg, link };
}

export const webFetchView: ToolLayoutView<WebFetchInput> = {
  clause: (_args, toolName, result) =>
    toolClause(toolName, result, usedToolPhrases(toolName)),
  render(args, level, context, result) {
    if (level === "one-line") {
      return renderOneLine(
        fetchHeader(args, false),
        result,
        webFetchView.render(args, "collapsed", context, result),
      );
    }
    const header = fetchHeader(args, level === "expanded");
    // What expanded's verbose header adds to the bare URL.
    const headerShowsMore =
      Boolean(stringField(args, "prompt")) ||
      Boolean(numberField(args, "offset"));
    const output =
      result === undefined || result.isError
        ? undefined
        : (result.toolUseResult as Partial<WebFetchOutput> | null | undefined);
    const summary = receivedSummary(output, context.style);
    if (result === undefined || summary === undefined) {
      const genericRendering =
        result === undefined
          ? undefined
          : defaultToolView.render(undefined, level, context, result);
      const genericBody =
        genericRendering === undefined ? [] : layoutBody(genericRendering);
      return level === "collapsed"
        ? {
            level,
            header,
            body: genericBody,
            nextLevelShowsMore:
              headerShowsMore ||
              (genericRendering?.level === "collapsed" &&
                genericRendering.nextLevelShowsMore),
          }
        : { level, header, body: genericBody };
    }
    const fetchedText: unknown = output?.result;
    const pageText = (
      typeof fetchedText === "string"
        ? fetchedText
        : toolResultContentText(result.content)
    ).trim();
    const summaryBlock: ToolBlock = { text: summary, part: "result" };
    if (level === "collapsed") {
      return {
        level,
        header,
        body: [summaryBlock],
        nextLevelShowsMore: headerShowsMore || pageText !== "",
      };
    }
    return {
      level,
      header,
      body:
        pageText === ""
          ? [summaryBlock]
          : [summaryBlock, { text: pageText, part: "result" }],
    };
  },
};
