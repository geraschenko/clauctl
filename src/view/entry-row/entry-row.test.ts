import { entryIdN } from "../../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "../../core/session/file.ts";
import { type EntryRow, entryRow } from "./entry-row.ts";
import { entryRowView } from "./entry-row-view.ts";
import type { ElementKind, ExpansionLevel } from "../element-view/index.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { DEFAULT_POLICY, policyLevel } from "../presentation-policy/index.ts";
import { PLAIN_STYLE } from "../style/index.ts";

const WIDTH = 80;
const NO_TOOLS: ReadonlyMap<string, ToolCall> = new Map();
const EVERY_ELEMENT_LEVEL = (): ExpansionLevel => "one-line";

interface Row {
  readonly glyph: string;
  readonly line: string;
  readonly size: number;
}

/** The entry's row at `levelOf`; undefined when nothing is shown. */
function rowOf(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  width: number,
): Row | undefined {
  const row = entryRow(
    entry,
    undefined,
    (toolCallId) => toolCalls.get(toolCallId),
    levelOf,
    undefined,
  );
  return row === undefined
    ? undefined
    : {
        glyph: row.glyph,
        // The row's line as the tree shows it (tree-lines.ts).
        line:
          entryRowView
            .render(row, {
              style: PLAIN_STYLE,
              width,
              markdownTheme: undefined,
              hyperlinks: false,
            })
            .elementLines.flat()[0] ?? "",
        size: row.size,
      };
}

/** The row with every element shown (it always exists). */
function shownRow(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  width: number,
): Row {
  const row = rowOf(entry, toolCalls, EVERY_ELEMENT_LEVEL, width);
  assert.ok(row !== undefined);
  return row;
}

/** `<glyph> <summary> <size>` of an entry, the shape every sink derives. */
function viewOf(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall> = NO_TOOLS,
): [string, string, number] {
  const row = shownRow(entry, toolCalls, WIDTH);
  return [row.glyph, row.line, row.size];
}

function userEntry(
  content: unknown,
  extra: Record<string, unknown> = {},
): SessionEntry {
  return {
    type: "user",
    version: "2.1.258",
    origin: { kind: "human" },
    message: { role: "user", content },
    ...extra,
  };
}

function assistantEntry(
  content: unknown,
  extra: Record<string, unknown> = {},
): SessionEntry {
  return {
    type: "assistant",
    message: {
      usage: {},
      role: "assistant",
      id: "msg_1",
      content,
      stop_reason: "end_turn",
      ...extra,
    },
  };
}

test("compact boundary and compact summary", () => {
  assert.deepEqual(
    viewOf({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { preTokens: 42_000 },
    }),
    ["═", "context compacted (42k tokens)", 0],
  );
  assert.deepEqual(viewOf({ type: "system", subtype: "compact_boundary" }), [
    "═",
    "context compacted",
    0,
  ]);
  assert.deepEqual(
    viewOf(
      userEntry("earlier\nwe", { isCompactSummary: true, origin: undefined }),
    ),
    ["□", "earlier we", 10],
  );
});

test("prompts: typed and steered", () => {
  assert.deepEqual(viewOf(userEntry("hi\n there")), ["❯", "hi there", 9]);
  assert.deepEqual(
    viewOf({
      type: "attachment",
      attachment: {
        type: "queued_command",
        prompt: "also\nsay",
        source_uuid: entryIdN(1),
      },
    }),
    ["❯", "also say", 8],
  );
});

test("attachments: type-prefixed view summary, sized by the wire rendering", () => {
  // A `rendered` snapshot is the size, wrapper included.
  assert.deepEqual(
    viewOf({
      type: "attachment",
      attachment: { type: "file", displayPath: "a.ts" },
      rendered: [{ content: "<system-reminder>\nabc\n</system-reminder>" }],
    }),
    ["⎘", "file: a.ts", 40],
  );
  // Without a snapshot the renderer's fallback guess is the size; an
  // empty view summary leaves the bare type.
  assert.deepEqual(
    viewOf({ type: "attachment", attachment: { type: "date_change" } }),
    ["⎘", "date_change", '{"type":"date_change"}'.length],
  );
  // The CLI renders nothing for this type: never reaches the assistant.
  assert.deepEqual(
    viewOf({
      type: "attachment",
      attachment: { type: "todo_reminder", content: [{ id: 1 }] },
    }),
    ["·", "todo_reminder: 1 item", 0],
  );
});

test("tool results: named through the tool-name map, error glyph, content size", () => {
  const result = (isError: boolean): SessionEntry => ({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: [{ type: "text", text: "abc" }, { type: "image" }],
          ...(isError && { is_error: true }),
        },
        { type: "tool_result", tool_use_id: "t2", content: "de" },
      ],
    },
  });
  // A non-text block shows as its `[<type>]` placeholder and counts in
  // the summary's size.
  assert.deepEqual(viewOf(result(false)), [
    "⤷",
    "tool → 2 lines, 11 bytes",
    3 + '{"type":"image"}'.length + 2,
  ]);
  const toolCalls = new Map([["t1", { name: "Read", input: {} }]]);
  assert.deepEqual(viewOf(result(true), toolCalls).slice(0, 2), [
    "✗",
    "Read → error: abc",
  ]);
  // A failure in a later or malformed (id-less) block marks the entry too;
  // the row shows the first result's line.
  for (const failed of [
    { type: "tool_result", tool_use_id: "t2", content: "x", is_error: true },
    { type: "tool_result", content: "x", is_error: true },
  ] as const) {
    const entry: SessionEntry = {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t1", content: "ok" },
          failed,
        ],
      },
    };
    assert.deepEqual(viewOf(entry, toolCalls).slice(0, 2), ["✗", "Read → ok"]);
  }
});

test("tool results: the call's view resolves the header from the entry's structured result", () => {
  const question = {
    question: "Cats or dogs?",
    options: [{ label: "Cats" }, { label: "Dogs" }],
  };
  const toolCalls = new Map([
    ["q1", { name: "AskUserQuestion", input: { questions: [question] } }],
  ]);
  const entry: SessionEntry = {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "q1", content: "…" }],
    },
    toolUseResult: { answers: { "Cats or dogs?": "Dogs" } },
  };
  assert.deepEqual(viewOf(entry, toolCalls).slice(0, 2), [
    "⤷",
    "AskUserQuestion, user answered(· Cats or dogs?) → Dogs",
  ]);
});

test("user text that is not a prompt", () => {
  assert.deepEqual(
    viewOf(userEntry("<command-name>/x</command-name>", { origin: undefined })),
    ["◌", "/x", 31],
  );
});

test("assistant: thinking, tool headers, text, stop reason, sizes", () => {
  assert.deepEqual(
    viewOf(
      assistantEntry(
        [
          { type: "thinking", thinking: "hmm\n  hm" },
          {
            type: "tool_use",
            id: "t1",
            name: "Bash",
            input: { description: "List", command: "ls\n-la", timeout: 5 },
          },
          { type: "text", text: "Looking." },
        ],
        { stop_reason: "tool_use" },
      ),
    ),
    // The first element's line is the row.
    ["▸", "(Thought) hmm hm", 8 + (4 + 6 + 1) + 8],
  );
  // All-thinking: the CLI drops the message from the wire.
  assert.deepEqual(
    viewOf(assistantEntry([{ type: "thinking", thinking: "" }])),
    ["✻", "Thought (text redacted)", 0],
  );
  assert.deepEqual(
    viewOf(assistantEntry([{ type: "redacted_thinking", data: "x" }])),
    ["✻", "Thought (text redacted)", 0],
  );
  assert.deepEqual(
    viewOf(
      assistantEntry([
        { type: "thinking", thinking: "hm" },
        { type: "text", text: "" },
      ]),
    ),
    ["●", "(Thought) hm", 2],
  );
  // An empty message is its empty text, behind the stop mark if any.
  assert.deepEqual(viewOf(assistantEntry([], { stop_reason: "refusal" })), [
    "●",
    "[refusal]",
    0,
  ]);
  assert.deepEqual(viewOf(assistantEntry([])), ["●", "", 0]);
  // The CLI files content as blocks (tests/sdk/api-message-facts.test.ts):
  // a string content is malformed, an `other` row.
  assert.deepEqual(viewOf(assistantEntry("plain\ntext")), [
    "·",
    "assistant",
    0,
  ]);
  // Header parts use the tool's display name and the entry's cwd.
  assert.deepEqual(
    viewOf({
      ...assistantEntry([
        {
          type: "tool_use",
          id: "t1",
          name: "Read",
          input: { file_path: "/repo/a.ts" },
        },
        {
          type: "tool_use",
          id: "t2",
          name: "WebSearch",
          input: { query: "q" },
        },
        { type: "tool_use", id: "t3", name: "Grep", input: "not a record" },
      ]),
      cwd: "/repo",
    }).slice(0, 2),
    ["▸", "Read(a.ts)"],
  );
});

test("headers are cut to width", () => {
  assert.equal(
    shownRow(userEntry("x".repeat(1000)), NO_TOOLS, 10).line.length,
    10,
  );
});

test("other: bookkeeping summaries, else type and subtype", () => {
  assert.deepEqual(viewOf({ type: "mode", mode: "normal" }), [
    "·",
    "normal",
    0,
  ]);
  assert.deepEqual(viewOf({ type: "system", subtype: "local_command" }), [
    "·",
    "system: local_command",
    0,
  ]);
  assert.deepEqual(viewOf({ type: "system" }), ["·", "system", 0]);
  assert.deepEqual(viewOf({ type: "new-type", subtype: "s" }), [
    "·",
    "new-type: s",
    0,
  ]);
  assert.deepEqual(viewOf({}), ["·", "unknown", 0]);
});

test("assistant blocks missing the fields the conversions read classify as other, not a crash", () => {
  for (const block of [
    { type: "thinking" },
    { type: "text", text: 3 },
    { type: "tool_use", id: "t1" },
  ]) {
    const row = shownRow(assistantEntry([block]), NO_TOOLS, WIDTH);
    assert.equal(typeof row.line, "string");
  }
});

/** Hides the kinds named `tool:<name>`, `hook:<event>:<output>` or by
 *  their discriminant. */
function hiding(
  ...hidden: string[]
): (elementKind: ElementKind) => ExpansionLevel {
  return (elementKind) =>
    hidden.includes(kindName(elementKind)) ? "hidden" : "one-line";
}

function kindName(elementKind: ElementKind): string {
  switch (elementKind.kind) {
    case "tool":
      return `tool:${elementKind.name}`;
    case "hook":
      return `hook:${elementKind.event}:${elementKind.output}`;
    case "notice":
      return `notice:${elementKind.notice}`;
    case "prompt":
    case "slashCommand":
    case "slashCommandOutput":
    case "bashInput":
    case "bashOutput":
    case "assistantText":
    case "thinking":
    case "thinkingRedacted":
    case "compactSummary":
    case "compactBoundary":
    case "other":
    case "injected":
    case "interrupt":
    case "control":
    case "attachment":
    case "allowFeedback":
      return elementKind.kind;
  }
}

function summaryOf(
  entry: SessionEntry,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  toolCalls: ReadonlyMap<string, ToolCall> = NO_TOOLS,
): string | undefined {
  return rowOf(entry, toolCalls, levelOf, WIDTH)?.line;
}

test("hidden elements drop out of the summary; the glyph keeps the whole entry", () => {
  const entry = assistantEntry([
    { type: "thinking", thinking: "hmm" },
    { type: "tool_use", id: "t1", name: "Read", input: { file_path: "a" } },
    { type: "text", text: "done" },
  ]);
  const row = rowOf(entry, NO_TOOLS, hiding("thinking", "tool:Read"), WIDTH);
  assert.deepEqual([row?.glyph, row?.line], ["▸", "done"]);
  assert.equal(
    summaryOf(entry, hiding("thinking", "tool:Read", "assistantText")),
    undefined,
  );
});

test("an abnormal stop shows no row when every element is hidden", () => {
  const entry = assistantEntry([{ type: "text", text: "" }], {
    stop_reason: "refusal",
  });
  assert.equal(summaryOf(entry, hiding("assistantText")), undefined);
});

test("a call.s results and hook outputs follow its tool kind; a hook output also its own key", () => {
  const toolCalls = new Map([
    ["t1", { name: "Read", input: {} }],
    ["t2", { name: "Bash", input: {} }],
  ]);
  const results: SessionEntry = {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: "a",
          is_error: true,
        },
        { type: "tool_result", tool_use_id: "t2", content: "b" },
      ],
    },
  };
  // The hidden Read's failure neither shows nor marks the summary.
  assert.equal(summaryOf(results, hiding("tool:Read"), toolCalls), "Bash → b");
  assert.equal(
    summaryOf(results, hiding("tool:Read", "tool:Bash"), toolCalls),
    undefined,
  );
  const hookContext: SessionEntry = {
    type: "attachment",
    attachment: {
      type: "hook_additional_context",
      toolUseID: "t2",
      hookName: "PostToolUse",
      hookEvent: "PostToolUse",
      content: ["note"],
    },
  };
  assert.equal(
    summaryOf(hookContext, hiding("tool:Bash"), toolCalls),
    undefined,
  );
  assert.notEqual(
    summaryOf(hookContext, hiding("attachment"), toolCalls),
    undefined,
  );
  assert.equal(
    summaryOf(hookContext, hiding("hook:PostToolUse:context"), toolCalls),
    undefined,
  );
  assert.notEqual(
    summaryOf(hookContext, hiding("hook:PostToolUse:error"), toolCalls),
    undefined,
  );
});

test("by default, a hook message and a hook context show", () => {
  const byDefault = (elementKind: ElementKind): ExpansionLevel =>
    policyLevel(DEFAULT_POLICY, elementKind);
  const hookEntry = (attachment: Record<string, unknown>): SessionEntry =>
    ({
      type: "attachment",
      attachment: {
        hookName: "Stop",
        hookEvent: "Stop",
        toolUseID: "stop-1",
        ...attachment,
      },
    }) as unknown as SessionEntry;
  assert.equal(
    summaryOf(
      hookEntry({ type: "hook_system_message", content: "remember tests" }),
      byDefault,
    ),
    "Stop: remember tests",
  );
  assert.equal(
    summaryOf(
      hookEntry({ type: "hook_additional_context", content: ["note"] }),
      byDefault,
    ),
    "Stop: note",
  );
});

test("user text is prompt or injected by the turn's origin", () => {
  assert.equal(summaryOf(userEntry("hi"), hiding("injected")), "hi");
  assert.equal(summaryOf(userEntry("hi"), hiding("prompt")), undefined);
  const injected = userEntry("note", { origin: undefined, isMeta: true });
  assert.equal(summaryOf(injected, hiding("injected")), undefined);
});

test("an entry without elements counts as one of its default kind", () => {
  assert.equal(summaryOf(assistantEntry([]), hiding()), "");
  assert.equal(
    summaryOf(assistantEntry([]), hiding("assistantText")),
    undefined,
  );
});

test("a multi-line command's row header is one line", () => {
  const entry: SessionEntry = {
    type: "user",
    message: {
      role: "user",
      content: "<bash-input>echo a\n  echo   b</bash-input>",
    },
  };
  assert.equal(shownRow(entry, NO_TOOLS, WIDTH).line, "! echo a echo b");
});

test("an interrupt marker reads with the interrupt glyph", () => {
  assert.deepEqual(
    viewOf(
      userEntry("[Request interrupted by user]", { origin: undefined }),
    ).slice(0, 2),
    ["↯", "[Request interrupted by user]"],
  );
});

test("a thought's seconds are the row's thinking seconds", () => {
  const row = entryRow(
    assistantEntry([{ type: "thinking", thinking: "hmm" }], { id: "m1" }),
    12.7,
    () => undefined,
    EVERY_ELEMENT_LEVEL,
    undefined,
  );
  assert.ok(row !== undefined);
  assert.deepEqual(
    entryRowView
      .render(row, {
        style: PLAIN_STYLE,
        width: WIDTH,
        markdownTheme: undefined,
        hyperlinks: false,
      })
      .elementLines.flat(),
    ["(Thought for 12s) hmm"],
  );
});

test("a message's thinking amounts show on its first row only", () => {
  const thinkingRow = (lastThoughtMessageId: string | undefined) =>
    entryRow(
      assistantEntry([{ type: "thinking", thinking: "hmm" }], { id: "m1" }),
      12.7,
      () => undefined,
      EVERY_ELEMENT_LEVEL,
      lastThoughtMessageId,
    );
  const lineOf = (row: EntryRow | undefined): string | undefined =>
    row === undefined
      ? undefined
      : entryRowView
          .render(row, {
            style: PLAIN_STYLE,
            width: WIDTH,
            markdownTheme: undefined,
            hyperlinks: false,
          })
          .elementLines.flat()[0];
  const first = thinkingRow(undefined);
  assert.equal(first?.lastThoughtMessageId, "m1");
  assert.equal(lineOf(first), "(Thought for 12s) hmm");
  const second = thinkingRow(first?.lastThoughtMessageId);
  assert.equal(second?.lastThoughtMessageId, "m1");
  assert.equal(lineOf(second), "(Thought) hmm");
});

test("the tree keeps an entry whose text is blank: its row has an empty line", () => {
  assert.deepEqual(viewOf(assistantEntry([{ type: "text", text: " \n" }])), [
    "●",
    "",
    2,
  ]);
  assert.deepEqual(viewOf(userEntry("  ")), ["❯", "", 2]);
});
