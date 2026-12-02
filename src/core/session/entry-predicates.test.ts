import assert from "node:assert/strict";
import type { UUID } from "node:crypto";
import { test } from "node:test";
import type { SessionEntry } from "./file.ts";
import {
  frameTextKind,
  toolResultOnly,
  userTextKind,
} from "./entry-predicates.ts";
import { entryToSessionMessage } from "./file.ts";

const uuid = (n: number): UUID =>
  `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000` as UUID;

/** A user entry with text that the CLI did not attribute to the human
 *  (command echo, isMeta expansion, task notification): origin-era writer,
 *  no `origin`. */
function nonHumanUserEntry(entryUuid: UUID, text: string): SessionEntry {
  return {
    uuid: entryUuid,
    parentUuid: null,
    type: "user",
    version: "2.1.258",
    message: { role: "user", content: text },
  };
}

/** A prompt the human typed, as an origin-era CLI records it. */
function userEntry(entryUuid: UUID, text: string): SessionEntry {
  return { ...nonHumanUserEntry(entryUuid, text), origin: { kind: "human" } };
}

function assistantEntry(entryUuid: UUID, text: string): SessionEntry {
  return {
    uuid: entryUuid,
    parentUuid: null,
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
    },
  };
}

test("userTextKind on origin-era entries is the CLI's origin verdict", () => {
  assert.ok(userTextKind(userEntry(uuid(1), "typed")) === "prompt");
  assert.ok(
    userTextKind(
      userEntry(
        uuid(1),
        "<command-message>spec</command-message><command-args>x</command-args>",
      ),
    ) === "prompt",
  );
  for (const entry of [
    nonHumanUserEntry(uuid(1), "<command-name>/compact</command-name>"),
    nonHumanUserEntry(
      uuid(1),
      "<local-command-stdout>Compacted</local-command-stdout>",
    ),
    nonHumanUserEntry(uuid(1), "[Request interrupted by user]"),
    nonHumanUserEntry(uuid(1), "plain text without origin"),
    { ...nonHumanUserEntry(uuid(1), "meta text"), isMeta: true },
    { ...nonHumanUserEntry(uuid(1), "recap"), isCompactSummary: true },
    {
      ...nonHumanUserEntry(uuid(1), "done"),
      origin: { kind: "task-notification" },
    },
    { ...nonHumanUserEntry(uuid(1), "done"), origin: { kind: "robot" } },
    { ...nonHumanUserEntry(uuid(1), "done"), origin: "human" },
    { ...assistantEntry(uuid(1), "reply"), origin: { kind: "human" } },
    {
      ...nonHumanUserEntry(uuid(1), ""),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
      },
    },
  ]) {
    assert.ok(userTextKind(entry) === "injected", JSON.stringify(entry));
  }
});

// TEMPORARY with the fallback (entry-predicates.ts PRE_ORIGIN_NON_HUMAN_PREFIXES).
test("userTextKind before 2.1.190 falls back to isMeta and the echo prefixes", () => {
  const old = (text: string, version?: string): SessionEntry => ({
    ...nonHumanUserEntry(uuid(1), text),
    ...(version === undefined ? { version: undefined } : { version }),
  });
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
    const stored: SessionEntry = {
      type: "user",
      uuid: uuid(1),
      sessionId: "s1",
      version: "2.1.200",
      origin: { kind },
      message: { role: "user", content: "text" },
    };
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
  const withContent = (content: unknown[]): SessionEntry => ({
    uuid: uuid(1),
    type: "user",
    message: { role: "user", content },
  });
  assert.equal(toolResultOnly(withContent([result])), true);
  assert.equal(
    toolResultOnly(withContent([result, { type: "text", text: "and text" }])),
    false,
  );
  assert.equal(toolResultOnly(nonHumanUserEntry(uuid(2), "text")), false);
});
