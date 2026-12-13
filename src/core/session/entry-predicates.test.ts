import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "./file.ts";
import {
  frameTextKind,
  toolResultOnly,
  userTextKind,
} from "./entry-predicates.ts";
import { entryToSessionMessage } from "./file.ts";
import {
  assistantEntry,
  nonHumanUserEntry,
  userEntry,
} from "./entry-fixtures.ts";

test("userTextKind on origin-era entries is the CLI's origin verdict", () => {
  assert.ok(userTextKind(userEntry()) === "prompt");
  assert.ok(
    userTextKind(
      userEntry({
        text: "<command-message>spec</command-message><command-args>x</command-args>",
      }),
    ) === "prompt",
  );
  for (const entry of [
    nonHumanUserEntry({ text: "<command-name>/compact</command-name>" }),
    nonHumanUserEntry({
      text: "<local-command-stdout>Compacted</local-command-stdout>",
    }),
    nonHumanUserEntry({ text: "[Request interrupted by user]" }),
    nonHumanUserEntry(),
    nonHumanUserEntry({ isMeta: true }),
    nonHumanUserEntry({ isCompactSummary: true }),
    nonHumanUserEntry({ origin: { kind: "task-notification" } }),
    nonHumanUserEntry({ origin: { kind: "robot" } }),
    nonHumanUserEntry({ origin: "human" }),
    assistantEntry({ origin: { kind: "human" } }),
    nonHumanUserEntry({
      content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
    }),
  ]) {
    assert.ok(userTextKind(entry) === "injected", JSON.stringify(entry));
  }
});

// TEMPORARY with the fallback (entry-predicates.ts PRE_ORIGIN_NON_HUMAN_PREFIXES).
test("userTextKind before 2.1.190 falls back to isMeta and the echo prefixes", () => {
  const old = (text: string, version?: string): SessionEntry =>
    nonHumanUserEntry({ text, version });
  assert.ok(userTextKind(old("typed", "2.1.126")) === "prompt");
  assert.ok(userTextKind(old("typed")) === "prompt");
  assert.ok(userTextKind(old("typed", "unversioned")) === "prompt");
  // Numeric, element-wise comparison: 2.1.9 precedes 2.1.190.
  assert.ok(userTextKind(old("typed", "2.1.9")) === "prompt");
  assert.ok(userTextKind(old("typed", "2.1.190")) === "injected");
  for (const text of [
    "<command-name>/compact</command-name>",
    "<local-command-stdout>Compacted</local-command-stdout>",
    "<bash-input>ls</bash-input>",
    "<bash-stdout>a b</bash-stdout>",
    "[Request interrupted by user]",
  ]) {
    assert.ok(userTextKind(old(text, "2.1.126")) === "injected", text);
  }
  assert.ok(
    userTextKind({ ...old("meta", "2.1.126"), isMeta: true }) === "injected",
  );
});

test("a stored record keeps origin and version, so it classifies like its entry", () => {
  for (const kind of ["human", "task-notification"]) {
    const stored = nonHumanUserEntry({ version: "2.1.200", origin: { kind } });
    const record = entryToSessionMessage(stored);
    assert.ok(record !== undefined);
    assert.equal(userTextKind(record), userTextKind(stored), kind);
  }
});

test("a live frame is human only by origin, never the pre-origin fallback", () => {
  const message = { role: "user", content: "plain text" };
  assert.equal(frameTextKind({ origin: { kind: "human" } }), "prompt");
  const frameWithoutOrigin: { origin?: unknown; message: unknown } = {
    message,
  };
  assert.equal(frameTextKind(frameWithoutOrigin), "injected");
  // The same shape as a stored record without version takes the fallback.
  assert.equal(userTextKind({ type: "user", message }), "prompt");
});

test("toolResultOnly is a tool result entry without text", () => {
  const result = { type: "tool_result", tool_use_id: "toolu_1", content: "ok" };
  assert.equal(toolResultOnly(nonHumanUserEntry({ content: [result] })), true);
  assert.equal(
    toolResultOnly(
      nonHumanUserEntry({
        content: [result, { type: "text", text: "and text" }],
      }),
    ),
    false,
  );
  assert.equal(toolResultOnly(nonHumanUserEntry()), false);
});
