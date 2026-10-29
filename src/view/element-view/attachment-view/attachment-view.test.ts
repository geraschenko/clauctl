import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAttachmentView } from "./attachment-view.ts";
import { attachmentViewFor } from "./attachment-view-for.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";
import { allowFeedbackContext } from "../../../core/protocol/index.ts";
import { renderingHeader } from "../view-rendering.ts";
import { PLAIN_STYLE } from "../../style/index.ts";

const WIDTH = 80;

/** The one-line header after its `<type>: ` prefix. */
function summaryOf(type: string, payload: unknown, maxChars = WIDTH): string {
  const header = renderingHeader(
    attachmentViewFor(type).render(payload, undefined, "one-line", {
      maxChars,
      type,
    }),
  );
  assert.ok(header !== undefined);
  if (header === type) {
    return "";
  }
  assert.ok(header.startsWith(`${type}: `), header);
  return header.slice(`${type}: `.length);
}

test("oneLinePrefix: collapses whitespace and stops at maxChars + 1", () => {
  assert.equal(oneLinePrefix("  a \n\t b  ", 10), "a b");
  assert.equal(oneLinePrefix("abcdef", 3), "abcd");
  assert.equal(oneLinePrefix("ab   cd", 3), "ab c");
  assert.equal(oneLinePrefix("", 5), "");
  assert.equal(oneLinePrefix("   ", 5), "");
});

test("oneLinePrefix: a trailing run is dropped when the input is exhausted, kept when it is the overflow character", () => {
  assert.equal(oneLinePrefix("ab \n ", 5), "ab");
  assert.equal(oneLinePrefix("ab cd", 2), "ab ");
  assert.equal(oneLinePrefix("abc  d", 3), "abc ");
});

test("total_tokens_reminder strips the tags", () => {
  const payload = { text: "<total_tokens>14973970 tokens left</total_tokens>" };
  assert.equal(
    summaryOf("total_tokens_reminder", payload),
    "14973970 tokens left",
  );
  assert.equal(summaryOf("total_tokens_reminder", {}), "");
});

test("todo/task reminders count items", () => {
  assert.equal(
    summaryOf("todo_reminder", { content: [], itemCount: 0 }),
    "0 items",
  );
  assert.equal(summaryOf("task_reminder", { content: [{ id: 1 }] }), "1 item");
});

test("file-like attachments show the display path", () => {
  assert.equal(
    summaryOf("file", { filename: "/x/a.ts", displayPath: "a.ts" }),
    "a.ts",
  );
  assert.equal(summaryOf("directory", { path: "/x" }), "/x");
});

test("hook_success: event, exit code and first output line", () => {
  assert.equal(
    summaryOf("hook_success", {
      hookEvent: "PostToolUse",
      exitCode: 0,
      stdout: "formatted\nmore",
      stderr: "!",
    }),
    "PostToolUse exit 0: formatted",
  );
  assert.equal(
    summaryOf("hook_success", { hookEvent: "Stop", exitCode: 2, content: "c" }),
    "Stop exit 2: c",
  );
  assert.equal(
    summaryOf("hook_success", { hookEvent: "Stop", exitCode: 0, stdout: "" }),
    "Stop exit 0",
  );
  // The whole composed line is bounded, prefix included.
  assert.equal(
    summaryOf(
      "hook_success",
      { hookEvent: "Stop", exitCode: 0, stdout: "x".repeat(100) },
      10,
    ).length,
    11,
  );
  // The bound is by code points and never leaves a split surrogate pair.
  assert.equal(
    summaryOf(
      "hook_success",
      { hookEvent: "S", exitCode: 0, stdout: "😀".repeat(20) },
      12,
    ),
    "S exit 0: 😀😀😀",
  );
});

test("date_change, deferred_tools_delta, skill_listing", () => {
  assert.equal(
    summaryOf("date_change", { newDate: "2026-09-23" }),
    "2026-09-23",
  );
  assert.equal(
    summaryOf("deferred_tools_delta", {
      addedNames: ["a", "b"],
      addedLines: ["x", "yz"],
      removedNames: ["c"],
    }),
    "+2 -1",
  );
  assert.equal(
    summaryOf("skill_listing", { skillCount: 4, content: "abc" }),
    "4 skills",
  );
  assert.equal(summaryOf("skill_listing", { names: ["a"] }), "1 skill");
});

test("unknown types take the default view: text, content, else JSON", () => {
  assert.equal(attachmentViewFor("brand_new"), defaultAttachmentView);
  assert.equal(attachmentViewFor("constructor"), defaultAttachmentView);
  assert.equal(summaryOf("brand_new", { text: "t\nx", content: "c" }), "t x");
  assert.equal(summaryOf("brand_new", { content: "c" }), "c");
  assert.equal(summaryOf("brand_new", { n: 1 }), '{"n":1}');
});

test("token_usage and instructions compress the wire text", () => {
  assert.equal(
    summaryOf("token_usage", { used: 42717, total: 180000, remaining: 137283 }),
    "42717/180000; 137283 remaining",
  );
  assert.equal(summaryOf("token_usage", { used: 1 }), "");
  assert.equal(
    summaryOf("instructions", {
      files: [
        { path: "/home/a/.claude/CLAUDE.md", type: "User" },
        { path: "/home/a/git/x/CLAUDE.md", type: "Project" },
        {
          path: "/home/a/.claude/projects/p/memory/MEMORY.md",
          type: "AutoMem",
        },
        { type: "Broken" },
      ],
    }),
    ".claude/CLAUDE.md, x/CLAUDE.md, memory/MEMORY.md",
  );
  assert.equal(summaryOf("instructions", {}), "");
});

test("hook_additional_context: allow feedback as typed; another hook's context under its hook name", () => {
  const payload = (content: string[]): unknown => ({
    type: "hook_additional_context",
    content,
    hookName: "PostToolUse:Bash",
    toolUseID: "toolu_1",
    hookEvent: "PostToolUse",
  });
  assert.equal(
    summaryOf(
      "hook_additional_context",
      payload([allowFeedbackContext('"anvil" is the secret word.')]),
    ),
    '"anvil" is the secret word.',
  );
  assert.equal(
    summaryOf("hook_additional_context", payload(["lint passed"])),
    "PostToolUse:Bash: lint passed",
  );
});

test("coalesced, an attachment gives a clause naming its type, with a count above one", () => {
  const rendering = attachmentViewFor("token_usage").render(
    { used: 1 },
    ["Token usage: 1"],
    "coalesced",
    { maxChars: WIDTH, type: "token_usage" },
  );
  assert.ok(rendering.level === "coalesced");
  const { coalescedClause } = rendering;
  assert.deepEqual(coalescedClause.kind, {
    kind: "attachment",
    type: "token_usage",
  });
  assert.equal(coalescedClause.pending, false);
  assert.equal(coalescedClause.amount, 1);
  assert.equal(coalescedClause.phrase(1, PLAIN_STYLE), "token_usage");
  assert.equal(coalescedClause.phrase(2, PLAIN_STYLE), "2×token_usage");
});
