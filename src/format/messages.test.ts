import { entryIdN, sessionIdN } from "../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { CanonicalEntryFilter } from "../core/session/entry-stream.ts";
import type { EntryId } from "../core/ids.ts";
import type { SessionEntry } from "../core/session/file.ts";
import {
  MessageProjector,
  type MessageRecord,
} from "../core/session/messages.ts";
import { decodeFormatInput } from "./input.ts";
import { MessageFormatter } from "./messages.ts";
import { formatSdkFrame, newFormatState } from "./sdk-frame.ts";
import type { MessageFormatOptions } from "./types.ts";
import {
  DEFAULT_POLICY,
  DEFAULT_SOURCE,
  parseShow,
  type PresentationPolicy,
} from "../view/presentation-policy/index.ts";

const OPTIONS: MessageFormatOptions = {
  presentationPolicy: DEFAULT_POLICY,
  width: 120,
};

/** The default policy with thinking coalesced, for tests of run lines. */
const THINKING_COALESCED: PresentationPolicy = [
  DEFAULT_SOURCE,
  parseShow("thinking=coalesced"),
];

/** The default policy with every tool at `level` (`--show tool:*=<level>`). */
function toolsAt(level: string): PresentationPolicy {
  return [DEFAULT_SOURCE, parseShow(`tool:*=${level}`)];
}

let uuidCounter = 0;
function uuid(): EntryId {
  uuidCounter += 1;
  return entryIdN(uuidCounter);
}

// The renderers only inspect the fields they read, so minimal stubs suffice
// (same convention as agent-state.test.ts).
function entry(fields: Record<string, unknown>): SessionEntry {
  return {
    uuid: uuid(),
    sessionId: sessionIdN(1),
    ...fields,
  } as SessionEntry;
}

function user(content: unknown): SessionEntry {
  return entry({ type: "user", message: { role: "user", content } });
}

let messageCount = 0;

/** An assistant entry; `message.id` names its API message (an API
 *  message's entries share it), fresh by default. */
function assistant(
  content: unknown[],
  model = "claude-fable-5",
  message: {
    id?: string;
    thinkingTokens?: number;
    stopReason?: string;
  } = {},
): SessionEntry {
  return entry({
    type: "assistant",
    message: {
      id: message.id ?? `msg_${++messageCount}`,
      role: "assistant",
      model,
      content,
      stop_reason: message.stopReason ?? null,
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        ...(message.thinkingTokens !== undefined && {
          output_tokens_details: { thinking_tokens: message.thinkingTokens },
        }),
      },
    },
  });
}

function toolUse(id: string, name: string, input: unknown): unknown {
  return { type: "tool_use", id, name, input };
}

function toolResultEntry(
  toolUseId: string,
  content: unknown,
  isError = false,
): SessionEntry {
  return user([
    {
      type: "tool_result",
      tool_use_id: toolUseId,
      content,
      ...(isError && { is_error: true }),
    },
  ]);
}

/** The full entries pipeline: filter → projector → formatter, concatenating
 *  every push and the final end — exactly what `format messages` writes. */
function format(
  entries: SessionEntry[],
  options: Partial<MessageFormatOptions> = {},
): string {
  const filter = new CanonicalEntryFilter();
  const projector = new MessageProjector();
  const formatter = new MessageFormatter({ ...OPTIONS, ...options });
  let output = "";
  for (const item of entries) {
    const accepted = filter.accept(item);
    if (accepted === undefined) {
      continue;
    }
    for (const record of projector.push(accepted)) {
      output += formatter.push(record);
    }
  }
  return output + formatter.end();
}

/** Body without the trailing `[cursor: …]` line, for tests about rendering
 *  rather than cursor mechanics. */
function formatBody(
  entries: SessionEntry[],
  options: Partial<MessageFormatOptions> = {},
): string {
  return format(entries, options).replace(/\n*\[cursor: [^\]]*\]\n$/u, "\n");
}

test("user message renders fully, cursor line last", () => {
  const message = user("Fix the test");
  assert.equal(
    format([message]),
    `== user ==\nFix the test\n\n[cursor: ${message.uuid}]\n`,
  );
});

test("runs form per element: a run line, then the message's text in its own block", () => {
  const output = formatBody(
    [
      assistant([
        { type: "thinking", thinking: "hidden reasoning" },
        toolUse("t1", "Read", { file_path: "src/foo.ts" }),
        { type: "text", text: "Reading the file." },
      ]),
    ],
    { presentationPolicy: THINKING_COALESCED },
  );
  assert.equal(
    output,
    "== assistant ==\n[Thought, reading 1 file]\n\nReading the file.\n",
  );
});

test("user text renders through its user-turn views", () => {
  const output = formatBody([
    user(
      "<command-name>/model</command-name><command-args>opus</command-args>" +
        "<local-command-stdout>Set model to opus</local-command-stdout>",
    ),
  ]);
  assert.equal(output, "== user ==\n/model opus\n⤷  Set model to opus\n");
});

test("a command's empty output shows (no output)", () => {
  const output = formatBody([
    user("<bash-input>true</bash-input>"),
    user("<bash-stdout></bash-stdout><bash-stderr></bash-stderr>"),
  ]);
  assert.equal(output, "== user ==\n! true\n\n⤷  (no output)\n");
});

test("tool call without preferred keys shows truncated JSON", () => {
  const output = formatBody(
    [assistant([toolUse("t1", "Custom", { alpha: "x".repeat(200) })])],
    { width: 20 },
  );
  assert.equal(
    output,
    `== assistant ==\nCustom({"alpha":"xxx\n    xxxxxxxxxxxxxx…)\n`,
  );
});

test("an expanded tool header wraps at the width", () => {
  const path = `src/${"x".repeat(40)}.ts`;
  const output = formatBody(
    [assistant([toolUse("t1", "Read", { file_path: path })])],
    { width: 20, presentationPolicy: toolsAt("expanded") },
  );
  assert.equal(
    output,
    "== assistant ==\nRead(src/xxxxxxxxxxx\n" +
      "    xxxxxxxxxxxxxxxx\n" +
      "    xxxxxxxxxxxxx.ts\n" +
      "    )\n",
  );
});

test("tool results are named by the preceding tool_use id", () => {
  const output = format(
    [
      assistant([toolUse("t1", "Edit", { file_path: "a.ts" })]),
      toolResultEntry("t1", "line1\nline2"),
    ],
    { presentationPolicy: toolsAt("collapsed") },
  );
  assert.match(output, /^Edit\(a\.ts\)\n⤷ {2}2 lines$/mu);
});

test("tool result with no known call falls back to 'tool'", () => {
  assert.match(format([toolResultEntry("mystery", "x")]), /^tool\n⤷ {2}x$/mu);
});

test("a one-line call prints its own view line, its result a row of its own", () => {
  const output = formatBody(
    [
      assistant([toolUse("t1", "Edit", { file_path: "a.ts" })]),
      toolResultEntry("t1", "line1\nline2"),
    ],
    { presentationPolicy: toolsAt("one-line") },
  );
  assert.equal(
    output,
    "== assistant ==\nEdit(a.ts)\n\nEdit(a.ts) → 2 lines, 11 bytes\n",
  );
});

test("a one-line tool outside a run shows the call and a result row, no bodies", () => {
  const output = formatBody(
    [
      assistant([
        { type: "text", text: "Editing" },
        toolUse("t1", "Edit", { file_path: "a.ts" }),
      ]),
      toolResultEntry("t1", "line1\nline2"),
    ],
    { presentationPolicy: toolsAt("one-line") },
  );
  assert.equal(
    output,
    "== assistant ==\nEditing\nEdit(a.ts)\n\nEdit(a.ts) → 2 lines, 11 bytes\n",
  );
});

test("tool:*=expanded shows the whole result text", () => {
  const output = format(
    [assistant([toolUse("t1", "Read", {})]), toolResultEntry("t1", "a\nb\nc")],
    { presentationPolicy: toolsAt("expanded") },
  );
  assert.match(output, /^Read\n⤷ {2}a\n {3}b\n {3}c$/mu);
});

test("tool:*=expanded shows a pending call's args below its header", () => {
  const output = formatBody(
    [assistant([toolUse("t1", "Grep", { pattern: "x", glob: "*.ts" })])],
    { presentationPolicy: toolsAt("expanded") },
  );
  assert.equal(
    output,
    '== assistant ==\nGrep(pattern: x)\n   {\n     "pattern": "x",\n     "glob": "*.ts"\n   }\n',
  );
});

test("collapsed, AskUserQuestion's answers and notes are never cut", () => {
  const notes = "n".repeat(40);
  const output = formatBody(
    [
      assistant([
        toolUse("t1", "AskUserQuestion", {
          questions: [
            { question: "Cats or dogs?", options: [{ label: "Cats" }] },
          ],
        }),
      ]),
      {
        ...toolResultEntry("t1", "answered"),
        toolUseResult: {
          answers: { "Cats or dogs?": "Dogs" },
          annotations: { "Cats or dogs?": { notes } },
        },
      },
    ],
    { width: 20 },
  );
  // Wrapped at the width, never cut.
  assert.match(output.replace(/\n +/gu, ""), new RegExp(notes, "u"));
  assert.doesNotMatch(output, /n…/u);
});

test("a collapsed error result shows its first line", () => {
  const output = format(
    [
      assistant([toolUse("t1", "Grep", { pattern: "x" })]),
      toolResultEntry("t1", "e1\ne2\ne3", true),
    ],
    { presentationPolicy: toolsAt("collapsed") },
  );
  assert.match(output, /^Grep\(pattern: x\)\n✗ {2}e1$/mu);
  assert.doesNotMatch(output, /e2/u);
});

test("result renders as a one-liner", () => {
  const message = {
    type: "result",
    subtype: "success",
    num_turns: 1,
    duration_ms: 12345,
    total_cost_usd: 0.0421,
  } as unknown as SDKMessage;
  assert.equal(
    formatSdkFrame(message, newFormatState(), OPTIONS),
    "[result: success, 1 turn, 12.3s, $0.0421]",
  );
});

test("model change renders as a control, but not for the first assistant message", () => {
  const output = format([
    assistant([{ type: "text", text: "one" }], "claude-fable-5"),
    assistant([{ type: "text", text: "two" }], "claude-fable-5"),
    assistant([{ type: "text", text: "three" }], "claude-opus-4-8"),
  ]);
  const changes = output.match(/\[model:[^\]]*\]/gu);
  assert.deepEqual(changes, ["[model: claude-fable-5 -> claude-opus-4-8]"]);
  assert.match(output, /\ntwo\n\n\[model: [^\]]*\]\n\nthree/u);
});

test("permission-mode entries render change controls only", () => {
  const mode = (permissionMode: string) =>
    ({ type: "permission-mode", permissionMode }) as SessionEntry;
  const output = format([mode("auto"), mode("auto"), mode("plan")]);
  assert.equal(output, "== assistant ==\n[permission-mode: auto -> plan]\n");
});

test("compact_boundary renders as the context compacted", () => {
  const boundary = entry({
    type: "system",
    subtype: "compact_boundary",
    compactMetadata: { trigger: "manual", preTokens: 12345 },
  });
  assert.equal(
    format([boundary]),
    `== assistant ==\ncontext compacted (12k tokens, manual)\n\n[cursor: ${boundary.uuid}]\n`,
  );
  assert.equal(
    formatBody([entry({ type: "system", subtype: "compact_boundary" })]),
    "== assistant ==\ncontext compacted\n",
  );
});

test("queued input renders as a one-line annotation cut to the width", () => {
  const long = `start ${"x".repeat(100)}`;
  const output = format(
    [
      { type: "queue-operation", operation: "enqueue", content: long },
    ] as SessionEntry[],
    { width: 100 },
  );
  assert.match(output, /^== user ==\n\[queued: start x+…\]\n$/u);
  assert.equal(output.trimEnd().split("\n")[1]!.length, 100);
});

test("empty stream renders nothing, uuid-less stream gets no cursor", () => {
  assert.equal(format([]), "");
  assert.equal(
    format([
      { type: "permission-mode", permissionMode: "auto" } as SessionEntry,
    ]),
    "",
  );
});

test("duplicate uuids are canonicalized first-wins", () => {
  const original = user("original");
  const mutated = {
    ...original,
    message: { role: "user", content: "mutated" },
  } as SessionEntry;
  const output = format([original, mutated]);
  assert.match(output, /original/u);
  assert.doesNotMatch(output, /mutated/u);
});

test("mixed text and tool_result content renders both", () => {
  const output = formatBody([
    user([
      { type: "text", text: "interrupted by user" },
      { type: "tool_result", tool_use_id: "t1", content: "partial" },
    ]),
  ]);
  assert.equal(
    output,
    "== user ==\ninterrupted by user\n\n== assistant ==\ntool\n⤷  partial\n",
  );
});

test("an interrupt record with a result flushes the run: its marker prints, its result apart", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    user([
      { type: "tool_result", tool_use_id: "r1", content: "partial" },
      { type: "text", text: "[Request interrupted by user for tool use]" },
    ]),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Reading 1 file]\n\n" +
      "[Request interrupted by user for tool use]\n\n" +
      "[Read 1 file]\n",
  );
});

test("an abnormal stop marks each element's header; a coalesced call rises to collapsed", () => {
  const output = formatBody([
    assistant(
      [
        { type: "text", text: "partial" },
        toolUse("r1", "Read", { file_path: "a.ts" }),
      ],
      undefined,
      { stopReason: "max_tokens" },
    ),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[max_tokens]\npartial\n[max_tokens] Read(a.ts)\n",
  );
});

test("pause_turn is a normal stop: no mark", () => {
  const output = formatBody([
    assistant([{ type: "text", text: "searching" }], undefined, {
      stopReason: "pause_turn",
    }),
  ]);
  assert.equal(output, "== assistant ==\nsearching\n");
});

test("redacted thinking prints its token count over the redaction", () => {
  const output = formatBody(
    [
      assistant([{ type: "redacted_thinking", data: "x" }], undefined, {
        thinkingTokens: 12,
      }),
    ],
    {
      presentationPolicy: [
        DEFAULT_SOURCE,
        parseShow("thinking-redacted=collapsed"),
      ],
    },
  );
  assert.equal(
    output,
    "== assistant ==\nThought for 12 tokens (text redacted)\n",
  );
});

test("the long tail of frame types gets a generic type/subtype one-liner", () => {
  const formatState = newFormatState();
  assert.equal(
    formatSdkFrame(
      {
        type: "command_lifecycle",
        command_uuid: "97d8936b-4948-446c-95d7-d7cc96ec24f5",
        state: "queued",
        uuid: "f37efad9-35e1-4bd2-ada6-6097898b148c",
        session_id: "60d6a525-86a5-4375-975b-a20c33938050",
      },
      formatState,
      OPTIONS,
    ),
    "[command_lifecycle]",
  );
  const statusFrame = {
    type: "system",
    subtype: "status",
  } as unknown as SDKMessage;
  assert.equal(
    formatSdkFrame(statusFrame, formatState, OPTIONS),
    "[system: status]",
  );
});

test("unprojected session-entry types are skipped silently", () => {
  const output = formatBody([
    entry({ type: "file-history-snapshot", snapshot: {} }),
    entry({ type: "attachment", attachment: {} }),
    entry({ type: "system", subtype: "init" }),
    user("hello"),
  ]);
  assert.equal(output, "== user ==\nhello\n");
});

/** The entry with a session-file timestamp, for thought-duration tests. */
function timestamped(fields: SessionEntry, epochMs: number): SessionEntry {
  return { ...fields, timestamp: new Date(epochMs).toISOString() };
}

test("a run line merges the views' clauses across messages, thinking tokens summed", () => {
  const output = formatBody(
    [
      user("go"),
      assistant(
        [
          { type: "thinking", thinking: "..." },
          toolUse("r1", "Read", { file_path: "a.ts" }),
        ],
        undefined,
        { thinkingTokens: 100 },
      ),
      toolResultEntry("r1", "ok"),
      assistant(
        [
          { type: "thinking", thinking: "..." },
          toolUse("r2", "Read", { file_path: "b.ts" }),
          toolUse("g1", "Grep", { pattern: "TODO" }),
        ],
        undefined,
        { thinkingTokens: 300 },
      ),
      toolResultEntry("r2", "ok"),
      toolResultEntry("g1", "match"),
      user("done"),
    ],
    { presentationPolicy: THINKING_COALESCED },
  );
  assert.equal(
    output,
    "== user ==\ngo\n\n" +
      "== assistant ==\n[Thought for 400 tokens, read 2 files, used Grep 1 time]\n\n" +
      "== user ==\ndone\n",
  );
});

test("coalescing renders bare thought without a thinking token count", () => {
  const output = formatBody(
    [assistant([{ type: "thinking", thinking: "..." }])],
    { presentationPolicy: THINKING_COALESCED },
  );
  assert.equal(output, "== assistant ==\n[Thought]\n");
});

test("a coalesced call with an error result prints once, with its result", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    toolResultEntry("r1", "boom", true),
  ]);
  assert.equal(output, "== assistant ==\nRead(a.ts)\n✗  boom\n");
});

test("thinking blocks at collapsed render one per block, the amounts on the first, a continued block without a header", () => {
  const output = formatBody(
    [
      timestamped(user("go"), 1000),
      timestamped(
        assistant([{ type: "thinking", thinking: "first" }], undefined, {
          id: "msg_split",
          thinkingTokens: 12,
        }),
        5000,
      ),
      timestamped(
        assistant([{ type: "thinking", thinking: "second" }], undefined, {
          id: "msg_split",
          thinkingTokens: 12,
        }),
        5400,
      ),
    ],
    { presentationPolicy: [DEFAULT_SOURCE, parseShow("thinking=collapsed")] },
  );
  assert.equal(
    output,
    "== user ==\ngo\n\n" +
      "== assistant ==\nThought for 12 tokens (4s)\nfirst\n\nsecond\n",
  );
});

test("blank (scrubbed) thinking still gives its clause", () => {
  const output = formatBody(
    [
      assistant([
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: "Done." },
      ]),
    ],
    {
      presentationPolicy: [
        DEFAULT_SOURCE,
        parseShow("thinking-redacted=coalesced"),
      ],
    },
  );
  assert.equal(output, "== assistant ==\n[Thought]\n\nDone.\n");
});

test("pending and settled clauses of one kind stay apart in a flushed run", () => {
  const output = formatBody([
    assistant([
      toolUse("r1", "Read", { file_path: "a.ts" }),
      toolUse("r2", "Read", { file_path: "b.ts" }),
    ]),
    toolResultEntry("r1", "ok"),
    user("stop"),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Read 1 file, reading 1 file]\n\n== user ==\nstop\n",
  );
});

test("a control is held while a coalesced call is pending", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    entry({
      type: "queue-operation",
      operation: "enqueue",
      content: "Also update the tests",
    }),
    toolResultEntry("r1", "ok"),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Read 1 file]\n\n== user ==\n[queued: Also update the tests]\n",
  );
});

test("a coalesced call still pending when the run is flushed gives its pending clause; its result a run of one", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    user("stop"),
    toolResultEntry("r1", "ok"),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Reading 1 file]\n\n== user ==\nstop\n\n" +
      "== assistant ==\n[Read 1 file]\n",
  );
});

test("the result of an already-flushed pending call, arriving while another call is pending, is a run of one", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    user("stop"),
    assistant([toolUse("r2", "Read", { file_path: "b.ts" })]),
    user([
      { type: "tool_result", tool_use_id: "r1", content: "ok" },
      { type: "tool_result", tool_use_id: "r2", content: "ok" },
    ]),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Reading 1 file]\n\n== user ==\nstop\n\n" +
      "== assistant ==\n[Read 1 file]\n\n[Read 1 file]\n",
  );
});

/** The formatter's output for raw message records, cursor line dropped. */
function formatRecords(records: readonly unknown[]): string {
  const formatter = new MessageFormatter(OPTIONS);
  let output = "";
  for (const record of records) {
    output += formatter.push(record as MessageRecord);
  }
  return (output + formatter.end()).replace(/\n*\[cursor: [^\]]*\]\n$/u, "\n");
}

const pendingReadRecord = {
  type: "assistant",
  uuid: entryIdN(1),
  session_id: sessionIdN(1),
  parent_tool_use_id: null,
  parent_agent_id: null,
  message: {
    content: [toolUse("r1", "Read", { file_path: "a.ts" })],
    stop_reason: "tool_use",
  },
};

test("a record that prints nothing waits behind a pending call", () => {
  const output = formatRecords([
    pendingReadRecord,
    {
      type: "stream_event",
      uuid: entryIdN(2),
      event: { type: "message_stop" },
    },
    {
      type: "user",
      uuid: entryIdN(3),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "r1", content: "ok" }],
      },
    },
  ]);
  assert.equal(output, "== assistant ==\n[Read 1 file]\n");
});

test("a result record flushes a pending call with its pending clause", () => {
  const formatter = new MessageFormatter(OPTIONS);
  assert.equal(formatter.push(pendingReadRecord as MessageRecord), "");
  const output = formatter.push({
    type: "result",
    uuid: entryIdN(4),
    subtype: "error_during_execution",
    num_turns: 1,
    duration_ms: 1000,
    total_cost_usd: 0.01,
  } as unknown as MessageRecord);
  assert.match(output, /^== assistant ==\n\[Reading 1 file\]\n\n\[result: /u);
});

test("an API message's thinking tokens count once across its entries", () => {
  const output = formatBody(
    [
      user("go"),
      assistant([{ type: "thinking", thinking: "first" }], undefined, {
        id: "msg_split",
        thinkingTokens: 100,
      }),
      assistant([{ type: "thinking", thinking: "second" }], undefined, {
        id: "msg_split",
        thinkingTokens: 100,
      }),
    ],
    { presentationPolicy: THINKING_COALESCED },
  );
  assert.equal(
    output,
    "== user ==\ngo\n\n== assistant ==\n[Thought for 100 tokens]\n",
  );
});

test("declined calls of one message print in its block", () => {
  const output = formatBody([
    assistant([
      toolUse("r1", "Read", { file_path: "a.ts" }),
      toolUse("r2", "Read", { file_path: "b.ts" }),
    ]),
    user([
      {
        type: "tool_result",
        tool_use_id: "r1",
        content: "boom",
        is_error: true,
      },
      {
        type: "tool_result",
        tool_use_id: "r2",
        content: "bang",
        is_error: true,
      },
    ]),
  ]);
  assert.equal(
    output,
    "== assistant ==\nRead(a.ts)\n✗  boom\nRead(b.ts)\n✗  bang\n",
  );
});

test("an error result splits its run: the run so far, the call and result, a new run", () => {
  const output = formatBody([
    assistant([
      toolUse("r1", "Read", { file_path: "a.ts" }),
      toolUse("r2", "Read", { file_path: "b.ts" }),
      toolUse("r3", "Read", { file_path: "c.ts" }),
    ]),
    user([
      { type: "tool_result", tool_use_id: "r1", content: "ok" },
      {
        type: "tool_result",
        tool_use_id: "r2",
        content: "boom",
        is_error: true,
      },
      { type: "tool_result", tool_use_id: "r3", content: "ok" },
    ]),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Read 1 file]\n\n" +
      "Read(b.ts)\n✗  boom\n\n[Read 1 file]\n",
  );
});

const ONE_LINE_BASH: PresentationPolicy = [
  DEFAULT_SOURCE,
  parseShow("thinking=coalesced"),
  parseShow("tool:Bash=one-line"),
];

test("lines after a pending coalesced call are held; a held call's result follows it", () => {
  const output = formatBody(
    [
      timestamped(user("go"), 1000),
      timestamped(
        assistant([
          { type: "thinking", thinking: "..." },
          toolUse("r1", "Read", { file_path: "a.ts" }),
          toolUse("b1", "Bash", { command: "ls" }),
          toolUse("r2", "Read", { file_path: "b.ts" }),
          toolUse("b2", "Bash", { command: "wc -l a.ts" }),
        ]),
        2000,
      ),
      toolResultEntry("r1", "ok"),
      toolResultEntry("b1", "one\ntwo"),
      toolResultEntry("r2", "ok"),
      toolResultEntry("b2", "3 a.ts"),
      user("done"),
    ],
    { presentationPolicy: ONE_LINE_BASH },
  );
  assert.equal(
    output,
    "== user ==\ngo\n\n" +
      "== assistant ==\n[Thought, read 1 file]\n\n" +
      "Bash(ls)\n\nBash(ls) → 2 lines, 7 bytes\n\n" +
      "[Read 1 file]\n\n" +
      "Bash(wc -l a.ts)\n\nBash(wc -l a.ts) → 3 a.ts\n\n" +
      "== user ==\ndone\n",
  );
});

test("a call line whose result never arrives renders without a summary", () => {
  const output = formatBody(
    [assistant([toolUse("b1", "Bash", { command: "true" })])],
    { presentationPolicy: ONE_LINE_BASH },
  );
  assert.equal(output, "== assistant ==\nBash(true)\n");
});

test("by default Bash is collapsed, outside runs", () => {
  const output = formatBody([
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    toolResultEntry("r1", "ok"),
    assistant([toolUse("b1", "Bash", { command: "ls" })]),
    toolResultEntry("b1", "one\ntwo"),
  ]);
  assert.equal(
    output,
    "== assistant ==\n[Read 1 file]\n\nBash(ls)\n\nBash(ls)\n⤷  2 lines\n",
  );
});

test("hidden elements print nothing and stay out of runs", () => {
  const output = formatBody(
    [
      assistant([
        { type: "thinking", thinking: "..." },
        toolUse("r1", "Read", { file_path: "a.ts" }),
        toolUse("b1", "Bash", { command: "ls" }),
      ]),
      toolResultEntry("r1", "ok"),
      toolResultEntry("b1", "one"),
      assistant([{ type: "text", text: "secret" }]),
    ],
    {
      presentationPolicy: [
        DEFAULT_SOURCE,
        parseShow("*=hidden"),
        parseShow("tool:Bash=one-line"),
      ],
    },
  );
  assert.equal(output, "== assistant ==\nBash(ls)\n\nBash(ls) → one\n");
});

test("tool:*=expanded disables coalescing", () => {
  const output = formatBody(
    [
      assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
      toolResultEntry("r1", "ok"),
    ],
    { presentationPolicy: toolsAt("expanded") },
  );
  assert.equal(output, "== assistant ==\nRead(a.ts)\n\nRead(a.ts)\n⤷  ok\n");
});

test("a header prints only when the speaker changes", () => {
  const output = formatBody([
    assistant([toolUse("e1", "Edit", { file_path: "a.ts" })]),
    toolResultEntry("e1", "done"),
    assistant([{ type: "text", text: "All set" }]),
    assistant([{ type: "text", text: "More" }]),
  ]);
  assert.equal(
    output,
    "== assistant ==\nEdit(a.ts)\n\n" +
      "Edit(a.ts)\n⤷  done\n\n" +
      "All set\n\n" +
      "More\n",
  );
});

test("a tool result directly after a user message gets an assistant header", () => {
  const output = formatBody([user("go"), toolResultEntry("t9", "hi")]);
  assert.equal(output, "== user ==\ngo\n\n== assistant ==\ntool\n⤷  hi\n");
});

test("a run is held back and flushed with the breaker's chunk", () => {
  const filter = new CanonicalEntryFilter();
  const projector = new MessageProjector();
  const formatter = new MessageFormatter(OPTIONS);
  const entries = [
    user("hi"),
    assistant([toolUse("r1", "Read", { file_path: "a.ts" })]),
    toolResultEntry("r1", "ok"),
    assistant([{ type: "text", text: "Done." }]),
  ];
  const chunks = entries.map((item) =>
    projector
      .push(filter.accept(item)!)
      .map((record) => formatter.push(record))
      .join(""),
  );
  assert.deepEqual(chunks, [
    "== user ==\nhi",
    "",
    "",
    "\n\n== assistant ==\n[Read 1 file]\n\nDone.",
  ]);
  assert.equal(formatter.end(), `\n\n[cursor: ${entries[3]!.uuid}]\n`);
});

test("formatted entries ≡ their projected records piped back as message JSONL", async () => {
  const entries = [
    user("Fix the torn-tail bug"),
    assistant(
      [toolUse("t1", "Read", { file_path: "src/core/session/file.ts" })],
      "claude-opus-5",
    ),
    toolResultEntry("t1", "27 lines"),
    assistant([{ type: "text", text: "Done." }], "claude-fable-5"),
  ];
  const direct = format(entries);

  const filter = new CanonicalEntryFilter();
  const projector = new MessageProjector();
  const records: MessageRecord[] = [];
  for (const item of entries) {
    const accepted = filter.accept(item);
    if (accepted !== undefined) {
      records.push(...projector.push(accepted));
    }
  }
  const jsonl = records.map((record) => `${JSON.stringify(record)}\n`).join("");
  const input = await decodeFormatInput(
    (async function* () {
      yield Buffer.from(jsonl);
    })(),
  );
  assert.equal(input.kind, "messages");
  assert(input.kind === "messages");
  const formatter = new MessageFormatter(OPTIONS);
  let piped = "";
  for await (const record of input.records) {
    piped += formatter.push(record);
  }
  piped += formatter.end();
  assert.equal(piped, direct);
});

test("user text the human did not type is injected, hideable apart from prompts", () => {
  const entries = [
    entry({
      type: "user",
      version: "2.1.200",
      origin: { kind: "human" },
      message: { role: "user", content: "typed" },
    }),
    entry({
      type: "user",
      version: "2.1.200",
      origin: { kind: "task-notification" },
      message: { role: "user", content: "notified" },
    }),
  ];
  assert.equal(
    formatBody(entries),
    "== user ==\ntyped\n\n== assistant ==\nnotified\n",
  );
  assert.equal(
    formatBody(entries, {
      presentationPolicy: [DEFAULT_SOURCE, parseShow("injected=hidden")],
    }),
    "== user ==\ntyped\n",
  );
});
