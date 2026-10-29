// claude's Agent (subagent) rendering: the subagent type and the description as
// the header arg and "Done (2 tool uses · 16.8k tokens · 14s)" from the
// structured result's totals; the prompt's first line collapsed, the full
// prompt expanded. The minute-range duration format is unobserved in captures;
// "Nm Ss" is our reading of it.

import type { AgentOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { AgentInput } from "./generated.ts";
import { stringArg } from "./args.ts";
import { defaultToolView } from "./default-tool-view.ts";
import {
  renderOneLine,
  renderCoalesced,
  withHeader,
} from "./shared-renderings.ts";
import type { ToolView, ToolPhrases } from "./tool-view.ts";
import { renderingBody, type ViewBlock } from "../view-rendering.ts";
import { toolResultContentText } from "../../element/index.ts";

interface AgentTotals {
  toolUses: number;
  tokens: number;
  durationMs: number;
}

/** Totals from the SDK's AgentOutput (its "completed" variant). The cast is
 *  Partial and the fields read are runtime-checked — the wire payload is
 *  untrusted. */
function agentTotals(structured: unknown): AgentTotals | undefined {
  const output = structured as
    Partial<Extract<AgentOutput, { status: "completed" }>> | null | undefined;
  const totalToolUseCount = output?.totalToolUseCount;
  const totalTokens = output?.totalTokens;
  const totalDurationMs = output?.totalDurationMs;
  if (
    typeof totalToolUseCount !== "number" ||
    typeof totalTokens !== "number" ||
    typeof totalDurationMs !== "number"
  ) {
    return undefined;
  }
  return {
    toolUses: totalToolUseCount,
    tokens: totalTokens,
    durationMs: totalDurationMs,
  };
}

function formatTokenCount(tokens: number): string {
  if (tokens < 1_000) {
    return String(tokens);
  }
  if (tokens < 1_000_000) {
    return `${(tokens / 1_000).toFixed(1)}k`;
  }
  return `${(tokens / 1_000_000).toFixed(1)}m`;
}

function formatDuration(durationMs: number): string {
  const seconds = Math.floor(durationMs / 1_000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function doneSummary(totals: AgentTotals): string {
  return (
    `Done (${totals.toolUses} tool use${totals.toolUses === 1 ? "" : "s"}` +
    ` · ${formatTokenCount(totals.tokens)} tokens` +
    ` · ${formatDuration(totals.durationMs)})`
  );
}

export const agentView: ToolView<AgentInput> = {
  render(args, level, context, result) {
    if (level === "coalesced") {
      return renderCoalesced(
        context,
        result,
        agentView.render(args, "collapsed", context, result),
        agentPhrases,
      );
    }
    const arg = [
      stringArg(args, "subagent_type"),
      stringArg(args, "description"),
    ]
      .filter((part) => part !== undefined)
      .join(" — ");
    const header = arg === "" ? {} : { arg };
    const totals =
      result === undefined || result.isError
        ? undefined
        : agentTotals(result.toolUseResult);
    if (level === "one-line") {
      const rendering = renderOneLine(
        header,
        result,
        agentView.render(args, "collapsed", context, result),
      );
      return totals === undefined
        ? rendering
        : withHeader(rendering, { arg: doneSummary(totals) });
    }
    const prompt = stringArg(args, "prompt") ?? "";
    const summary: ViewBlock[] =
      totals === undefined
        ? []
        : [{ text: doneSummary(totals), kind: "result" }];
    const renderedResult =
      result === undefined
        ? undefined
        : defaultToolView.render(undefined, level, context, result);
    const resultBody =
      renderedResult === undefined ? [] : renderingBody(renderedResult);
    if (level === "collapsed") {
      const [firstLine = ""] = prompt.split("\n");
      return {
        level,
        header,
        body: [
          ...(firstLine === ""
            ? []
            : [{ text: firstLine, kind: "plain" as const }]),
          ...(totals === undefined ? resultBody : summary),
        ],
        // Expanded adds the prompt's later lines, and the result content
        // that the Done line or its collapsed summary stands in for.
        nextLevelShowsMore:
          prompt.includes("\n") ||
          (totals === undefined
            ? renderedResult?.level === "collapsed" &&
              renderedResult.nextLevelShowsMore
            : result === undefined ||
              toolResultContentText(result.content).trim() !== ""),
      };
    }
    return {
      level,
      header,
      body: [
        ...summary,
        ...(prompt === "" ? [] : [{ text: prompt, kind: "plain" as const }]),
        ...resultBody,
      ],
    };
  },
};

const agentPhrases: ToolPhrases = {
  settled: (count) => `ran ${count} agent${count === 1 ? "" : "s"}`,
  pending: (count) => `running ${count} agent${count === 1 ? "" : "s"}`,
};
