// claude 2.1.211's Agent (subagent) rendering: the description as the
// header arg and "Done (2 tool uses · 16.8k tokens · 14s)" from the
// structured result's totals. The minute-range duration format is
// unobserved in captures; "Nm Ss" is our reading of it.

import type { AgentOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import type { AgentInput } from "./generated.ts";
import { stringArg } from "./args.ts";
import { summarizedBody } from "./default-tool-view.ts";
import type { ToolView } from "./tool-view.ts";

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

export const agentView: ToolView<AgentInput> = {
  header(args) {
    // TDC: Let's also show subagent_type in the header
    const description = stringArg(args, "description");
    return description === undefined ? {} : { arg: description };
  },
  body(args, level, context, result) {
    const totals =
      result === undefined || result.isError
        ? undefined
        : agentTotals(result.toolUseResult);
    const summary =
      totals === undefined
        ? undefined
        : `Done (${totals.toolUses} tool use${totals.toolUses === 1 ? "" : "s"}` +
          ` · ${formatTokenCount(totals.tokens)} tokens` +
          ` · ${formatDuration(totals.durationMs)})`;
    // TDC: When expanded, I want the body to show the subagent prompt. When collapsed, I want to show perhaps the first line or first 100 characters of the prompt. Maybe the way it should work is that when the level is "collapsed", the TUI should truncate the body rather than wrapping it. Then we wouldn't have to pick an arbitrary cutoff here.
    return summarizedBody(summary, args, level, context, result);
  },
  foldLabel(count) {
    return `ran ${count} agent${count === 1 ? "" : "s"}`;
  },
};
