import { testEntryId } from "../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CanonicalEntryFilter } from "../core/session/entry-stream.ts";
import type { SessionEntry } from "../core/session/file.ts";
import { EntryFormatter, type EntryFormatOptions } from "./entries.ts";
import { decodeFormatInput, type FormatInput } from "./input.ts";

const OPTIONS: EntryFormatOptions = {
  timestamps: false,
  full: false,
  width: 120,
};

const ENTRY_ID = testEntryId("7f3f2c9e-93d1-4b8a-b1a2-000000000001");
/** What displayUuid renders for ENTRY_ID. */
const UUID_DISPLAY = "7f3f2c9e";

/** The entry's line, first in its stream, without the newline. */
function line(
  entry: Record<string, unknown>,
  options: Partial<EntryFormatOptions> = {},
): string {
  return new EntryFormatter({ ...OPTIONS, ...options })
    .push(entry as SessionEntry)
    .trimEnd();
}

/** `body` padded so `size` ends at the OPTIONS width. */
function withSize(body: string, size: string, width = OPTIONS.width): string {
  return `${body.padEnd(width - size.length - 1)} ${size}`;
}

test("uuid column shows the uuid, type is padded, summary and size follow", () => {
  assert.equal(
    line({
      uuid: ENTRY_ID,
      type: "user",
      message: { role: "user", content: "Fix the torn-tail bug" },
    }),
    withSize(`${UUID_DISPLAY} user       Fix the torn-tail bug`, "21"),
  );
});

test("uuid-less entries blank-pad the uuid column; a 0 size shows no column", () => {
  const rendered = line({
    type: "queue-operation",
    operation: "enqueue",
    content: "Also update the tests",
  });
  assert.equal(
    rendered,
    `${" ".repeat(8)} queue-operation enqueue: Also update the tests`,
  );
});

test("an assistant entry prints its first element's line", () => {
  assert.equal(
    line({
      uuid: ENTRY_ID,
      type: "assistant",
      message: {
        stop_reason: null,
        usage: {},
        role: "assistant",
        id: "msg_1",
        content: [
          { type: "thinking", thinking: "..." },
          { type: "tool_use", id: "t1", name: "Read", input: {} },
          { type: "text", text: "reading the parser" },
        ],
      },
    }),
    withSize(`${UUID_DISPLAY} assistant  (Thought) ...`, "21"),
  );
});

test("tool results name their tool once the stream carried the call", () => {
  const call = {
    uuid: ENTRY_ID,
    type: "assistant",
    message: {
      stop_reason: null,
      usage: {},
      role: "assistant",
      content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
    },
  } as SessionEntry;
  const resultEntry = {
    uuid: ENTRY_ID,
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: "ok!" }],
    },
  };
  assert.match(line(resultEntry), / user {7}tool → ok! +3$/u);
  const entryFormatter = new EntryFormatter(OPTIONS);
  entryFormatter.push(call);
  assert.match(
    entryFormatter.push(resultEntry as SessionEntry),
    / user {7}Read → ok! +3\n$/u,
  );
});

test("bookkeeping types get concise summaries", () => {
  assert.match(
    line({ uuid: ENTRY_ID, type: "system", subtype: "compact_boundary" }),
    / system {5}context compacted *$/u,
  );
  assert.match(
    line({ uuid: ENTRY_ID, type: "system", subtype: "local_command" }),
    / system {5}system: local_command *$/u,
  );
  assert.match(
    line({ type: "permission-mode", permissionMode: "plan" }),
    / permission-mode plan *$/u,
  );
  assert.match(line({ type: "mode", mode: "normal" }), / mode {7}normal *$/u);
  assert.match(line({ type: "ai-title", aiTitle: "Testing" }), / Testing *$/u);
  assert.match(
    line({ type: "custom-title", customTitle: "My run" }),
    / My run *$/u,
  );
  assert.match(
    line({ type: "last-prompt", lastPrompt: "What?" }),
    / What\? *$/u,
  );
  assert.match(
    line({ type: "queue-operation", operation: "dequeue" }),
    / queue-operation dequeue *$/u,
  );
  assert.match(
    line({ type: "attachment", attachment: { type: "deferred_tools_delta" } }),
    / attachment deferred_tools_delta: \+0 -0 +31$/u,
  );
  assert.match(
    line({
      type: "file-history-snapshot",
      snapshot: { trackedFileBackups: { "a.ts": {}, "b.ts": {} } },
    }),
    / 2 tracked file backups *$/u,
  );
  assert.match(
    line({ type: "file-history-delta", trackingPath: "src/a.ts" }),
    / src\/a\.ts *$/u,
  );
});

test("unknown types render as their type rather than disappearing", () => {
  assert.match(
    line({ type: "brand-new-type", detail: 7 }),
    / brand-new-type brand-new-type *$/u,
  );
});

test("summaries are one-lined and truncated to the width budget", () => {
  const rendered = line(
    {
      uuid: ENTRY_ID,
      type: "user",
      message: { role: "user", content: `multi\nline ${"x".repeat(200)}` },
    },
    { width: 80 },
  );
  assert.equal(rendered.length, 80);
  assert.match(rendered, /multi line x+… +211$/u);
});

test("the size column is aligned by code points", () => {
  const rendered = line({
    uuid: ENTRY_ID,
    type: "user",
    message: { role: "user", content: "😀 hi" },
  });
  assert.equal([...rendered].length, OPTIONS.width);
  assert.match(rendered, /😀 hi +5$/u);
});

test("--timestamps prefixes the entry timestamp", () => {
  const rendered = line(
    {
      uuid: ENTRY_ID,
      type: "user",
      timestamp: "2026-07-29T00:00:00.000Z",
      message: { role: "user", content: "hi" },
    },
    { timestamps: true },
  );
  assert.equal(
    rendered,
    withSize(`2026-07-29T00:00:00.000Z ${UUID_DISPLAY} user       hi`, "2"),
  );
});

test("--full appends the raw entry JSON", () => {
  const entry = { uuid: ENTRY_ID, type: "mode", mode: "normal" };
  assert.equal(
    line(entry, { full: true }),
    `${UUID_DISPLAY} mode       normal ${JSON.stringify(entry)}`,
  );
});

async function formatEntriesInput(input: FormatInput): Promise<string> {
  assert.equal(input.kind, "entries");
  if (input.kind !== "entries") {
    return "";
  }
  const filter = new CanonicalEntryFilter();
  const entryFormatter = new EntryFormatter(OPTIONS);
  let output = "";
  for await (const entry of input.records) {
    const accepted = filter.accept(entry);
    if (accepted !== undefined) {
      output += entryFormatter.push(accepted);
    }
  }
  return output;
}

test("get-entries document and raw JSONL of the same session format identically", async () => {
  // Duplicate-heavy: the re-persisted copy must never render.
  const entries = [
    {
      uuid: ENTRY_ID,
      type: "user",
      message: { role: "user", content: "hi" },
    },
    { type: "queue-operation", operation: "dequeue" },
    {
      uuid: ENTRY_ID,
      type: "user",
      message: { role: "user", content: "mutated" },
    },
    {
      uuid: "7f3f2c9e-93d1-4b8a-b1a2-000000000002",
      type: "assistant",
      message: {
        stop_reason: null,
        usage: {},
        role: "assistant",
        id: "msg_2",
        content: [],
      },
    },
  ];
  const jsonl = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  const document = JSON.stringify(
    { entries, leaf: { entryId: ENTRY_ID } },
    null,
    2,
  );
  const feed = (text: string) =>
    decodeFormatInput(
      (async function* () {
        yield Buffer.from(text);
      })(),
    );
  const fromJsonl = await formatEntriesInput(await feed(jsonl));
  const fromDocument = await formatEntriesInput(await feed(document));
  assert.equal(fromJsonl, fromDocument);
  assert.match(fromJsonl, /hi/u);
  assert.doesNotMatch(fromJsonl, /mutated/u);
});

test("a thought's seconds run from its parent entry's timestamp in the stream", () => {
  const parent = {
    uuid: ENTRY_ID,
    type: "user",
    timestamp: "2026-11-15T10:00:00.000Z",
    message: { role: "user", content: "Think" },
  } as SessionEntry;
  const thought = {
    uuid: testEntryId("7f3f2c9e-93d1-4b8a-b1a2-000000000002"),
    parentUuid: ENTRY_ID,
    type: "assistant",
    timestamp: "2026-11-15T10:00:12.500Z",
    message: {
      stop_reason: null,
      usage: {},
      role: "assistant",
      id: "m1",
      content: [{ type: "thinking", thinking: "hmm" }],
    },
  } as SessionEntry;
  const entryFormatter = new EntryFormatter(OPTIONS);
  entryFormatter.push(parent);
  assert.match(
    entryFormatter.push(thought),
    /assistant +\(Thought for 12s\) hmm/,
  );
});
