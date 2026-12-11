import { testSessionId } from "../../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import type { NonNullableUsage } from "@anthropic-ai/claude-agent-sdk";
import {
  freshSessionState,
  initialAgentState,
} from "../../core/agent-state/index.ts";
import type { AgentState } from "../../core/protocol/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { ANSI_STYLE } from "../../view/style/index.ts";
import { FooterComponent } from "./footer.ts";

const provider: ReadonlyFooterDataProvider = {
  getGitBranch: () => "main",
  getExtensionStatuses: () => new Map(),
  getAvailableProviderCount: () => 0,
  onBranchChange: () => () => {},
};

function footerLines(state: AgentState, width = 80): string[] {
  const footer = new FooterComponent(provider);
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
  assert.ok(stripAnsi(line).includes("(1%) • cache ✗ • claude-opus-4-8"));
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
  assert.ok(statusLineOf(0).includes(ANSI_STYLE.warning("cache ✗")));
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
  // 86k of the 200k window is 43%; the cache served 84k of the 86k.
  assert.ok(text.endsWith("86k (43%) • cache 98% • claude-opus-4-8 • high"));
  assert.ok(line.includes("\u001b[38;5;246m⏸ manual"));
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

test("1M-suffixed models use the 1M context window", () => {
  const text = stripAnsi(
    footerLines(
      withUsage({ ...initialAgentState(), model: "claude-sonnet-5[1m]" }),
    )[1]!,
  );
  assert.ok(text.includes("86k (9%) • cache 98% • claude-sonnet-5[1m]"));
});

test("no provider: cwd line renders without a branch", () => {
  const footer = new FooterComponent(undefined);
  footer.setState({ ...initialAgentState(), cwd: "/srv/work" });
  assert.equal(stripAnsi(footer.render(80)[0]!), "/srv/work");
});
