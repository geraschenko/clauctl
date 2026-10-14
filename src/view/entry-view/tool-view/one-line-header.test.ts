import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { oneLineHeader } from "./one-line-header.ts";

const FULL = {
  description: "List files",
  arg: "ls -la /tmp",
  outcome: "exit 2",
};

test("oneLineHeader: every part within budget", () => {
  assert.equal(
    oneLineHeader("Bash", FULL, false, 80),
    "[Bash: List files — ls -la /tmp → exit 2]",
  );
  assert.equal(oneLineHeader("Read", {}, true, 80), "[Read → error]");
});

test("oneLineHeader: clips the arg, then the description, then the outcome", () => {
  assert.equal(
    oneLineHeader("Bash", FULL, false, 36),
    "[Bash: List files — ls -l… → exit 2]",
  );
  // The arg would keep under two columns: dropped with its separator.
  assert.equal(
    oneLineHeader("Bash", FULL, false, 28),
    "[Bash: List files → exit 2]",
  );
  assert.equal(
    oneLineHeader("Bash", FULL, false, 24),
    "[Bash: List f… → exit 2]",
  );
  assert.equal(oneLineHeader("Bash", FULL, false, 16), "[Bash → exit 2]");
  assert.equal(oneLineHeader("Bash", FULL, false, 12), "[Bash → ex…]");
});

test("oneLineHeader: the name clips last; below that, a hard cut", () => {
  assert.equal(oneLineHeader("WebFetch", FULL, false, 7), "[WebF…]");
  assert.equal(oneLineHeader("WebFetch", FULL, false, 3), "[We");
  assert.equal(oneLineHeader("WebFetch", FULL, false, 0), "");
});

// "日本語のファイル名" ("Japanese file name") and "検索ツール" ("search
// tool"): every character is wide, two display columns.
test("oneLineHeader: budgets in display columns", () => {
  const header = oneLineHeader(
    "Read",
    { arg: "日本語のファイル名" },
    false,
    16,
  );
  assert.equal(header, "[Read: 日本語…]");
  assert.ok(visibleWidth(header) <= 16);
  assert.equal(oneLineHeader("検索ツール", {}, false, 4), "[検");
  assert.equal(oneLineHeader("検索ツール", {}, false, 6), "[検…]");
});
