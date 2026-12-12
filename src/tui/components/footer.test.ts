import { testSessionId } from "../../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import type { NonNullableUsage } from "@anthropic-ai/claude-agent-sdk";
import {
  freshSessionState,
  initialAgentState,
} from "../../core/agent-state/index.ts";
import type { AgentState, TaskState } from "../../core/protocol/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { ANSI_STYLE } from "../../view/style/index.ts";
import { FooterComponent, msUntilCacheTimeChanges } from "./footer.ts";

const provider: ReadonlyFooterDataProvider = {
  getGitBranch: () => "main",
  getExtensionStatuses: () => new Map(),
  getAvailableProviderCount: () => 0,
  onBranchChange: () => () => {},
};

const NOW_MS = Date.parse("2026-12-12T12:00:00.000Z");

function footerLines(
  state: AgentState,
  width = 80,
  nowMs: number = NOW_MS,
): string[] {
  const footer = new FooterComponent(provider, () => nowMs);
  footer.setState(state);
  return footer.render(width);
}

const usage = {
  input_tokens: 1_000,
  output_tokens: 1,
  cache_read_input_tokens: 84_000,
  cache_creation_input_tokens: 1_000,
} as NonNullableUsage;

/** `base` with a query file whose last assistant reported `usage`. */
function withUsage(
  base: AgentState,
  lastUsage: NonNullableUsage = usage,
): AgentState {
  const sessionId = testSessionId("aaaaaaaa-0000-4000-8000-000000000001");
  return {
    ...base,
    querySessionId: sessionId,
    sessions: { [sessionId]: { ...freshSessionState(), lastUsage } },
  };
}

test("cwd line: ~-abbreviated cwd with the provider's branch", () => {
  const lines = footerLines({
    ...initialAgentState(),
    cwd: `${process.env.HOME}/repo`,
  });
  assert.equal(stripAnsi(lines[0]!), "~/repo (main)");
});

test("status line: a request the cache served nothing of is marked as a miss", () => {
  const line = footerLines(
    withUsage(
      { ...initialAgentState(), model: "claude-opus-4-8" },
      { ...usage, cache_read_input_tokens: 0 },
    ),
    80,
  )[1]!;
  assert.ok(stripAnsi(line).includes("k • cache 0% • claude-opus-4-8"));
});

test("status line: a cache share under half is coloured as a miss, a higher one is not", () => {
  const statusLineOf = (cacheRead: number): string => {
    const line = footerLines(
      withUsage(
        { ...initialAgentState(), model: "claude-opus-4-8" },
        {
          ...usage,
          cache_read_input_tokens: cacheRead,
          cache_creation_input_tokens: 85_000 - cacheRead,
        },
      ),
      80,
    )[1]!;
    return line;
  };
  assert.ok(statusLineOf(6_000).includes(ANSI_STYLE.warning("cache 7%")));
  assert.ok(statusLineOf(0).includes(ANSI_STYLE.warning("cache 0%")));
  assert.ok(statusLineOf(84_000).includes(ANSI_STYLE.grey("cache 98%")));
});

test("status line: colored mode left, context • model • effort right-aligned", () => {
  const line = footerLines(
    withUsage({
      ...initialAgentState(),
      permissionMode: "default",
      model: "claude-opus-4-8",
      effortLevel: "high",
    }),
    80,
  )[1]!;
  const text = stripAnsi(line);
  assert.equal(text.length, 80);
  assert.ok(text.startsWith("⏸ manual"));
  // The cache served 84k of the 86k.
  assert.ok(
    text.endsWith("context 86k • cache 98% • claude-opus-4-8 • high"),
    text,
  );
  assert.ok(line.includes("\u001b[38;5;246m⏸ manual"));
});

test("status line: a live subagent count sits left of the parts that are always there", () => {
  const state = withUsage({
    ...initialAgentState(),
    permissionMode: "default",
    model: "claude-opus-4-8",
    effortLevel: "high",
  });
  const liveTask: TaskState = {
    taskId: "task-1",
    description: "explore",
    background: false,
    status: "running",
    pendingPermissions: [],
    unresolvedToolUses: [],
  };
  const withoutTask = stripAnsi(footerLines(state)[1]!);
  const withTask = stripAnsi(
    footerLines({ ...state, tasks: [liveTask, liveTask] })[1]!,
  );
  const alwaysShownParts = "context 86k • cache 98% • claude-opus-4-8 • high";
  assert.ok(withoutTask.endsWith(`  ${alwaysShownParts}`), withoutTask);
  assert.ok(withTask.endsWith(`2 subagents • ${alwaysShownParts}`), withTask);
});

test("per-mode indicators use claude's glyphs and colors with our labels", () => {
  const modeLine = (mode: AgentState["permissionMode"]): string =>
    footerLines({ ...initialAgentState(), permissionMode: mode })[1]!;
  assert.ok(
    modeLine("acceptEdits").includes("\u001b[38;5;147m⏵⏵ accept edits"),
  );
  assert.ok(modeLine("plan").includes("\u001b[38;5;73m⏸ plan"));
  assert.ok(modeLine("auto").includes("\u001b[38;5;220m⏵⏵ auto"));
  assert.ok(modeLine("dontAsk").includes("\u001b[38;5;211m⏵⏵ don't ask"));
});

test("unresolved segments: usage/effort omitted, unset mode/model called out", () => {
  const line = footerLines(initialAgentState())[1]!;
  const text = stripAnsi(line);
  assert.ok(text.startsWith("? unset mode"));
  assert.ok(line.includes("[38;5;220m? unset mode"));
  assert.ok(text.endsWith("  unset model"));
  assert.ok(!text.includes("•"));
});

test("no provider: cwd line renders without a branch", () => {
  const footer = new FooterComponent(undefined, () => NOW_MS);
  footer.setState({ ...initialAgentState(), cwd: "/srv/work" });
  assert.equal(stripAnsi(footer.render(80)[0]!), "/srv/work");
});

test("status line: the session's cost follows the cache share, and is absent until reported", () => {
  const base = withUsage({ ...initialAgentState(), model: "claude-opus-4-8" });
  assert.ok(!stripAnsi(footerLines(base, 100)[1]!).includes("$"));
  const sessionId = base.querySessionId!;
  const line = footerLines(
    {
      ...base,
      sessions: {
        [sessionId]: {
          ...base.sessions[sessionId]!,
          sessionTotals: {
            source: "result",
            totalCostUsd: 12.4812,
            modelTotals: {},
          },
        },
      },
    },
    100,
  )[1]!;
  assert.ok(
    stripAnsi(line).includes("cache 98% • $12.48 • claude-opus-4-8"),
    stripAnsi(line),
  );
});

test("status line: the session's cache share follows the last request's, summed over models", () => {
  const base = withUsage({ ...initialAgentState(), model: "claude-opus-4-8" });
  const sessionId = base.querySessionId!;
  const modelTotals = {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheCreationEphemeral5mInputTokens: 0,
    cacheCreationEphemeral1hInputTokens: 0,
    webSearchRequests: 0,
    costUSD: 0,
  };
  const statusLineOf = (
    perModel: Record<string, typeof modelTotals>,
    lastUsage: NonNullableUsage = usage,
  ): string =>
    footerLines(
      {
        ...base,
        sessions: {
          [sessionId]: {
            ...base.sessions[sessionId]!,
            lastUsage,
            sessionTotals: {
              source: "result",
              totalCostUsd: 1,
              modelTotals: perModel,
            },
          },
        },
      },
      100,
    )[1]!;
  // 600 + 150 read of 1000 input tokens in all.
  const twoModels = {
    "claude-opus-4-8": {
      ...modelTotals,
      inputTokens: 100,
      cacheReadInputTokens: 600,
      cacheCreationInputTokens: 100,
    },
    "claude-haiku-4-5": {
      ...modelTotals,
      inputTokens: 50,
      cacheReadInputTokens: 150,
    },
  };
  assert.ok(
    stripAnsi(statusLineOf(twoModels)).includes(
      "context 86k • cache 98%|75% • $1.00",
    ),
    stripAnsi(statusLineOf(twoModels)),
  );
  // The cache time follows the session's share.
  const timedLine = footerLines(
    {
      ...base,
      sessions: {
        [sessionId]: {
          ...base.sessions[sessionId]!,
          sessionTotals: {
            source: "result",
            totalCostUsd: 1,
            modelTotals: twoModels,
          },
          cacheExpiryEstimateMs: NOW_MS + 43.5 * 60_000,
        },
      },
    },
    100,
  )[1]!;
  assert.ok(
    stripAnsi(timedLine).includes("cache 98%|75% 43min • $1.00"),
    stripAnsi(timedLine),
  );
  // Only the last request's share is coloured as a miss.
  assert.ok(
    statusLineOf(twoModels, {
      ...usage,
      cache_read_input_tokens: 0,
    }).includes(ANSI_STYLE.warning("cache 0%") + ANSI_STYLE.grey("|75%")),
  );
  // Totals that count no input give no session share.
  assert.ok(
    stripAnsi(statusLineOf({ "claude-opus-4-8": modelTotals })).includes(
      "cache 98% • $1.00",
    ),
  );
});

test("status line: the cache time is whole minutes left, then expired, and absent without an estimate", () => {
  const base = withUsage({ ...initialAgentState(), model: "claude-opus-4-8" });
  const sessionId = base.querySessionId!;
  const cachePartAt = (secondsBeforeExpiry: number): string => {
    const statusLineText = stripAnsi(
      footerLines(
        {
          ...base,
          sessions: {
            [sessionId]: {
              ...base.sessions[sessionId]!,
              cacheExpiryEstimateMs: NOW_MS + secondsBeforeExpiry * 1000,
            },
          },
        },
        100,
      )[1]!,
    );
    return statusLineText.slice(
      statusLineText.indexOf("cache"),
      statusLineText.indexOf(" • claude"),
    );
  };
  assert.equal(cachePartAt(3600 - 20), "cache 98% 59min");
  assert.equal(cachePartAt(43 * 60 + 30), "cache 98% 43min");
  assert.equal(cachePartAt(43 * 60), "cache 98% 43min");
  assert.equal(cachePartAt(30), "cache 98% 0min");
  assert.equal(cachePartAt(0), "cache 98% expired");
  assert.equal(cachePartAt(-600), "cache 98% expired");
  assert.ok(stripAnsi(footerLines(base, 100)[1]!).includes("cache 98% • "));
});

test("msUntilCacheTimeChanges aims at the next minute change, then at expiry", () => {
  const minuteMs = 60_000;
  // 43min 30s left reads `43min` until just under 43 minutes are left.
  assert.equal(
    msUntilCacheTimeChanges(NOW_MS + 43.5 * minuteMs, NOW_MS),
    30_001,
  );
  // Exactly 43 minutes still reads `43min`; one ms later it reads `42min`.
  assert.equal(msUntilCacheTimeChanges(NOW_MS + 43 * minuteMs, NOW_MS), 1);
  // `0min` holds until expiry.
  assert.equal(msUntilCacheTimeChanges(NOW_MS + 30_000, NOW_MS), 30_000);
  assert.equal(msUntilCacheTimeChanges(NOW_MS, NOW_MS), undefined);
  assert.equal(msUntilCacheTimeChanges(NOW_MS - 1, NOW_MS), undefined);
});
