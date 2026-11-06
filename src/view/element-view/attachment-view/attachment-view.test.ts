import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAttachmentView } from "./attachment-view.ts";
import { attachmentViewFor } from "./attachment-view-for.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";
import type { PresentationContext } from "../element-rendering.ts";
import { PLAIN_STYLE } from "../../style/index.ts";

const CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};

/** The one-line line after its `<type>: ` prefix. */
function summaryOf(type: string, payload: unknown): string {
  const rendering = attachmentViewFor(type).render(
    payload,
    undefined,
    "one-line",
    { ...CONTEXT, type },
  );
  assert.ok(rendering.level === "one-line", rendering.level);
  const [header] = rendering.lines;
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
  // The bound is by code points and never leaves a split surrogate pair.
  assert.equal(oneLinePrefix("😀".repeat(20), 2), "😀😀😀");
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

test("coalesced, an attachment gives a clause naming its type, with a count above one", () => {
  const rendering = attachmentViewFor("token_usage").render(
    { used: 1 },
    ["Token usage: 1"],
    "coalesced",
    { ...CONTEXT, type: "token_usage" },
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
