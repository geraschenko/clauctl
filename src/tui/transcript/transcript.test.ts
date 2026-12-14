import { entryIdN } from "../../core/id-fixtures.ts";
import { asEntryId, type EntryId } from "../../core/ids.ts";
import assert from "node:assert/strict";
import { subscriptionResolvedNode } from "../../core/resolution-buffer/resolved-node-fixtures.ts";
import {
  DEFAULT_POLICY,
  DEFAULT_SOURCE,
  parseShow,
} from "../../view/presentation-policy/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { test } from "node:test";
import {
  Container,
  KeybindingsManager,
  setKeybindings,
} from "@earendil-works/pi-tui";
import { CLAUCTL_KEYBINDINGS } from "../keybindings.ts";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { allowFeedbackContext } from "../../core/protocol/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { AgentState } from "../../core/protocol/index.ts";
import type { SubscriptionResolvedNode } from "../../core/resolution-buffer/index.ts";
import { Transcript } from "./transcript.ts";
import { AssistantMessageComponent } from "../components/assistant-message.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../../core/session/entry-fixtures.ts";

// The TUI hints read clauctl's keybindings (runInteractive installs them).
setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));

// The Edit view's expanded diff reads pi's theme singleton; the TUI
// entrypoints initialize it the same way.
initTheme("dark");

// The renderer only inspects the fields the conversions read
// (src/view/element/), so partial stubs cast through unknown suffice — the
// same fixture style as streaming-message.test.ts. Shapes are carved from real session
// jsonl entries, reduced to the minimum.

// Each message gets its own uuid: the renderer renders a uuid's content
// once, and these tests are about content, not identity.
/** The entry ids the fixtures name, keyed by the short label the tests and
 *  their comments use for the entry (`u1` a prompt, `a1` its reply). */
const ENTRY_ID = {
  s1: entryIdN(1),
  m1: entryIdN(2),
  m2: entryIdN(3),
  e1: entryIdN(4),
  a1: entryIdN(5),
  a2: entryIdN(6),
  r1: entryIdN(7),
  b1: entryIdN(8),
  cs1: entryIdN(9),
  b2: entryIdN(10),
  u3: entryIdN(11),
  u1: entryIdN(12),
  u4: entryIdN(13),
  o1: entryIdN(14),
  o0: entryIdN(15),
  o2: entryIdN(16),
  s0: entryIdN(17),
  a0: entryIdN(18),
  i1: entryIdN(19),
  nobody: entryIdN(20),
  s: entryIdN(21),
  u2: entryIdN(22),
  q1: entryIdN(23),
  h1: entryIdN(24),
  h2: entryIdN(25),
  unseen: entryIdN(26),
  u0: entryIdN(27),
  loginCommand: entryIdN(28),
  loginOutput: entryIdN(29),
  prunedCommand: entryIdN(30),
  compactOutput: entryIdN(31),
  bashIn: entryIdN(32),
  bashOut: entryIdN(33),
  streamStop: entryIdN(34),
  streamDelta: entryIdN(35),
  streamThinking: entryIdN(36),
  streamNested: entryIdN(37),
};

let nextUuid = 0;

/** A wire message's usage without counts: the fixtures pin rendering,
 *  not token phrases. */
const NO_USAGE = { input_tokens: 0, output_tokens: 0 };

function assistantMessage(
  content: unknown[],
  parentToolUseId: string | null = null,
): SDKMessage {
  nextUuid += 1;
  return {
    type: "assistant",
    uuid: entryIdN(0x2000 + nextUuid),
    parent_tool_use_id: parentToolUseId,
    message: {
      id: `msg-${nextUuid}`,
      content,
      stop_reason: null,
      usage: NO_USAGE,
    },
  } as unknown as SDKMessage;
}

function userMessage(content: unknown): SDKUserMessage {
  nextUuid += 1;
  return {
    type: "user",
    uuid: entryIdN(0x2000 + nextUuid),
    parent_tool_use_id: null,
    message: { role: "user", content },
  } as unknown as SDKUserMessage;
}

function toolResultMessage(
  toolUseId: string,
  text: string,
  isError = false,
): SDKMessage {
  return userMessage([
    {
      type: "tool_result",
      tool_use_id: toolUseId,
      content: [{ type: "text", text }],
      is_error: isError,
    },
  ]) as SDKMessage;
}

function sessionEntry(entry: Record<string, unknown>): SessionEntry {
  return entry as unknown as SessionEntry;
}

/** An entry that never pended (the history, a rebuild). */
function appendEntry(transcript: Transcript, entry: SessionEntry): void {
  transcript.appendResolvedEntry(entry);
}

/** The node the merge resolved for `uuid`, with `entry` as its
 *  `sessionEntry` twin when the file recorded one. The transcript reads
 *  neither the event's daemon-computed fields nor the state. */
function resolvedNode(
  entryId: EntryId,
  entry: SessionEntry | undefined,
): SubscriptionResolvedNode {
  return subscriptionResolvedNode(
    entryId,
    entry === undefined
      ? []
      : [
          {
            kind: "sessionEntry",
            entry,
            twinExpectation: "none",
            leaf: null,
            awaitingAnchors: [],
          },
        ],
    {} as AgentState,
  );
}

/** Rendered plain text: ANSI/OSC stripped, blank edges trimmed. */
function renderedText(container: Container): string {
  return container
    .render(80)
    .map((line) =>
      // eslint-disable-next-line no-control-regex
      line.replaceAll(/\u001b\][^\u0007]*\u0007|\u001b\[[0-9;?]*[A-Za-z]/g, ""),
    )
    .join("\n")
    .trim();
}

/** How many times `text` occurs in the rendered plain text. */
function occurrences(container: Container, text: string): number {
  return renderedText(container).split(text).length - 1;
}

function makeRenderer(presentationPolicy = DEFAULT_POLICY): {
  renderer: Transcript;
  container: Container;
} {
  const container = new Container();
  return { renderer: new Transcript(container, presentationPolicy), container };
}

/** The default policy with thinking coalesced, for tests of fold runs and
 *  the thinking toggle. */
const THINKING_COALESCED = [DEFAULT_SOURCE, parseShow("thinking=coalesced")];

test("assistant text renders; resolved Reads fold by default and expand", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "text", text: "hello" },
      { type: "tool_use", id: "tool-1", name: "Read", input: { file: "x" } },
      { type: "tool_use", id: "tool-2", name: "Read", input: { file: "y" } },
    ]),
  );
  renderer.append(toolResultMessage("tool-1", "file contents here"));
  renderer.append(toolResultMessage("tool-2", "other contents"));
  const collapsed = renderedText(container);
  assert.match(collapsed, /hello/);
  assert.match(collapsed, /Read 2 files \(ctrl\+o to expand\)/);
  assert.doesNotMatch(collapsed, /file contents here/);
  renderer.setToolsExpanded(true);
  const expanded = renderedText(container);
  assert.match(expanded, /Read/);
  assert.match(expanded, /file contents here/);
});

test('a coalesced tool without its own clause folds as "Used <Name> N times"', () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "grep-1", name: "Grep", input: { pattern: "x" } },
      { type: "tool_use", id: "grep-2", name: "Grep", input: { pattern: "y" } },
    ]),
  );
  renderer.append(toolResultMessage("grep-1", "match"));
  renderer.append(toolResultMessage("grep-2", "match"));
  const collapsed = renderedText(container);
  // Capitalized: the run has no thinking clause to lead with.
  assert.match(collapsed, /Used Grep 2 times \(ctrl\+o to expand\)/);
  // Exactly the width the full line needs with padding: the hint is cut in,
  // not wrapped below.
  assert.match(
    stripAnsi(container.render(38).join("\n")),
    /^ {2}Used Grep 2 tim… \(ctrl\+o to expand\) *$/mu,
  );
  assert.doesNotMatch(collapsed, /match/);
});

test("an errored read-only call does not fold", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "grep-3", name: "Grep", input: { pattern: "z" } },
    ]),
  );
  renderer.append(toolResultMessage("grep-3", "permission denied", true));
  const text = renderedText(container);
  assert.match(text, /Grep/);
  assert.match(text, /permission denied/);
  // Unfolded: the call's own header, not a fold line.
  assert.match(text, /^▸ Grep\(pattern: z\)$/mu);
});

test("a result for an unknown toolCallId shows as its own item, in the unknown call's terms", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantMessage([{ type: "text", text: "hello" }]));
  renderer.append(toolResultMessage("no-such-tool", "orphan output"));
  assert.equal(renderedText(container), "● hello\n\n  orphan output");
});

test("append(user) renders prompt text unless the frame is a replay", () => {
  const { renderer, container } = makeRenderer();
  renderer.append({
    ...userMessage("a replay"),
    isReplay: true,
  } as unknown as SDKMessage);
  renderer.append({
    ...userMessage("a subagent's task prompt"),
    parent_tool_use_id: "task-1",
  });
  assert.equal(renderedText(container), "");
  renderer.append(userMessage("a live prompt"));
  assert.match(renderedText(container), /a live prompt/);
  // The CLI writes `isReplay: false` (events.jsonl:150); only true hides.
  renderer.append({
    ...userMessage("an ordinary prompt"),
    isReplay: false,
  } as unknown as SDKMessage);
  assert.match(renderedText(container), /an ordinary prompt/);
});

test("append(user) with an image alone draws its mark; with nothing to show, nothing", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    userMessage([{ type: "tool_result", tool_use_id: "toolu_x", content: "" }]),
  );
  assert.equal(renderedText(container), "");
  renderer.append(userMessage([{ type: "image", source: {} }]));
  assert.equal(renderedText(container), "❯ [image]");
});

test("stream events drive a streaming component that the assistant message finalizes", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: ENTRY_ID.s,
      parent_tool_use_id: null,
      event,
    }) as unknown as SDKMessage;
  renderer.append(
    streamEvent({
      type: "message_start",
      message: { id: "msg_s", usage: NO_USAGE },
    }),
  );
  renderer.append(
    streamEvent({
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "par" },
    }),
  );
  renderer.append(
    streamEvent({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "tial" },
    }),
  );
  assert.match(renderedText(container), /partial/);
  renderer.append(
    assistantFrame(ENTRY_ID.s1, "msg_s", [
      { type: "text", text: "final text" },
    ]),
  );
  // The block's own item; the stream, still open for the rest of the
  // response, is now empty and draws nothing.
  assert.equal(renderedText(container), "● final text");
  renderer.append(streamEvent({ type: "message_stop" }));
  assert.equal(renderedText(container), "● final text");
});

test("each assistant frame of a response takes its block out of the stream, in order", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: ENTRY_ID.s,
      parent_tool_use_id: null,
      event,
    }) as unknown as SDKMessage;
  const textBlock = (index: number, text: string): void => {
    renderer.append(
      streamEvent({
        type: "content_block_start",
        index,
        content_block: { type: "text", text },
      }),
    );
  };
  renderer.append(
    streamEvent({
      type: "message_start",
      message: { id: "msg_m", usage: NO_USAGE },
    }),
  );
  textBlock(0, "first block");
  renderer.append(
    assistantFrame(ENTRY_ID.m1, "msg_m", [
      { type: "text", text: "first block" },
    ]),
  );
  textBlock(1, "second partial");
  // Item for block 0 ahead of the stream rendering block 1.
  assert.match(renderedText(container), /first block[\s\S]*second partial/);
  assert.equal(occurrences(container, "first block"), 1);
  renderer.append(
    assistantFrame(ENTRY_ID.m2, "msg_m", [
      { type: "text", text: "second block" },
    ]),
  );
  renderer.append(streamEvent({ type: "message_stop" }));
  assert.equal(renderedText(container), "● first block\n\n● second block");
});

test("a block's entry ahead of its frame leaves the stream open for the rest of the response", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: ENTRY_ID.s,
      parent_tool_use_id: null,
      event,
    }) as unknown as SDKMessage;
  renderer.append(
    streamEvent({
      type: "message_start",
      message: { id: "msg_e", usage: NO_USAGE },
    }),
  );
  renderer.append(
    streamEvent({
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "partial" },
    }),
  );
  appendEntry(
    renderer,
    assistantEntry({
      uuid: ENTRY_ID.e1,
      apiMessageId: "msg_e",
      text: "entry text",
    }),
  );
  // The entry's item, then the stream, emptied of the entry's block.
  assert.equal(renderedText(container), "● entry text");
  renderer.append(
    assistantFrame(ENTRY_ID.e1, "msg_e", [
      { type: "text", text: "entry text" },
    ]),
  );
  assert.equal(renderedText(container), "● entry text");
  renderer.append(
    streamEvent({
      type: "content_block_start",
      index: 1,
      content_block: { type: "text", text: "still streaming" },
    }),
  );
  assert.match(renderedText(container), /entry text[\s\S]*still streaming/);
  renderer.append(streamEvent({ type: "message_stop" }));
  assert.equal(renderedText(container), "● entry text");
});

test("parent_tool_use_id routes content nested under the owning tool", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "task-1", name: "Task", input: {} },
    ]),
  );
  renderer.append(
    assistantMessage([{ type: "text", text: "subagent says hi" }], "task-1"),
  );
  // Below expanded, the subagent transcript hides behind the Task's own
  // expand hint, on its call line, and adds nothing at the top level.
  assert.equal(renderedText(container), "▸ Task (ctrl+o to expand)");
  renderer.setToolsExpanded(true);
  assert.match(renderedText(container), /subagent says hi/);
});

/** A Task call at `level` with one nested text message. */
function taskWithSubagentText(level: string): string {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow(`tool:Task=${level}`),
  ]);
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "task-1", name: "Task", input: {} },
    ]),
  );
  renderer.append(
    assistantMessage([{ type: "text", text: "subagent says hi" }], "task-1"),
  );
  return renderedText(container);
}

test("a subagent's expand hint is its call's, on the call line at one-line and collapsed; a lone coalesced call shows at one-line", () => {
  for (const level of ["coalesced", "one-line", "collapsed"]) {
    const lines = taskWithSubagentText(level)
      .split("\n")
      .filter((line) => line !== "");
    assert.equal(lines.length, 1, level);
    assert.match(lines[0] ?? "", /Task.*\(ctrl\+o to expand\)/, level);
  }
});

test("a subagent's coalesced thinking forms a run in its transcript", () => {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("tool:Task=expanded"),
    parseShow("thinking=coalesced"),
  ]);
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "task-1", name: "Task", input: {} },
    ]),
  );
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "hmm" }], "task-1"),
  );
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "more" }], "task-1"),
  );
  const text = renderedText(container);
  assert.equal(text.match(/Thought/g)?.length, 1);
  assert.doesNotMatch(text, /hmm|more/);
});

test("appendEntry: boundary banner, user prompt + result resolution, assistant", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      message: { role: "user", content: "replayed prompt" },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a1,
      message: {
        usage: {},
        id: "msg_101",
        content: [{ type: "tool_use", id: "tool-9", name: "Grep", input: {} }],
        stop_reason: "tool_use",
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u2,
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "tool-9",
            content: [{ type: "text", text: "grep output" }],
          },
        ],
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { preTokens: 156_000, postTokens: 12_000 },
    }),
  );
  // Grep is read-only, so the resolved call folds until expanded.
  renderer.setToolsExpanded(true);
  const text = renderedText(container);
  assert.match(text, /replayed prompt/);
  assert.match(text, /Grep/);
  assert.match(text, /grep output/);
  assert.match(text, /context compacted \(156k → 12k tokens\)/);
});

test("compact banner omits token counts the boundary does not carry", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { preTokens: 156_000 },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({ type: "system", subtype: "compact_boundary" }),
  );
  const text = renderedText(container);
  assert.match(text, /context compacted \(156k tokens\)/);
  assert.match(text, /context compacted$/m);
});

test("appendEntry skips meta and sidechain entries", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.m1,
      isMeta: true,
      message: { role: "user", content: "meta noise" },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.s1,
      isSidechain: true,
      message: { role: "user", content: "sidechain noise" },
    }),
  );
  assert.equal(renderedText(container), "");
});

test("appendEntry renders a queued_command attachment as the user turn it was; other attachments render nothing", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.q1,
      attachment: { type: "queued_command", prompt: "also say QUEUED" },
    }),
  );
  const rendered = renderedText(container);
  assert.match(rendered, /❯ also say QUEUED/);
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.r1,
      attachment: { type: "total_tokens_reminder" },
    }),
  );
  assert.equal(renderedText(container), rendered);
});

test("coalesced attachments join the run as their type, counted per type", () => {
  const container = new Container();
  const renderer = new Transcript(container, [
    DEFAULT_SOURCE,
    parseShow("attachment:*=coalesced"),
  ]);
  for (const [uuid, type] of [
    ["t1", "total_tokens_reminder"],
    ["t2", "total_tokens_reminder"],
    ["d1", "date_change"],
  ]) {
    appendEntry(
      renderer,
      sessionEntry({ type: "attachment", uuid, attachment: { type } }),
    );
  }
  const text = renderedText(container);
  assert.match(text, /^2×total_tokens_reminder, date_change/);
  assert.doesNotMatch(text, /^ {2}total_tokens_reminder/m);
});

test("appendEntry renders a hook_additional_context attachment once, under the tool it names, which then does not fold", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a1,
      message: {
        usage: {},
        id: "msg_102",
        content: [
          {
            type: "tool_use",
            id: "tool-1",
            name: "Read",
            input: { file_path: "/tmp/x" },
          },
        ],
        stop_reason: "tool_use",
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tool-1", content: "done" },
        ],
      },
    }),
  );
  const hookEntry = sessionEntry({
    type: "attachment",
    uuid: ENTRY_ID.h1,
    attachment: {
      type: "hook_additional_context",
      content: [allowFeedbackContext("zebra feedback")],
      hookName: "PostToolUse:Read",
      hookEvent: "PostToolUse",
      toolUseID: "tool-1",
    },
  });
  appendEntry(renderer, hookEntry);
  appendEntry(renderer, hookEntry);
  const text = renderedText(container);
  assert.match(text, /^ {2}⤷ {2}zebra feedback$/mu, "no item of its own");
  assert.match(text, /^▸ Read\(\/tmp\/x\)$/mu, "unfolded");
  assert.doesNotMatch(text, /The user approved|PostToolUse/);
  assert.equal(text.split("zebra feedback").length, 2, "rendered once");
  assert.ok(text.indexOf("Read") < text.indexOf("zebra feedback"));
  // A plain context draws under its tool at the default policy's
  // one-line.
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.h2,
      attachment: {
        type: "hook_additional_context",
        content: ["lint passed"],
        hookName: "PostToolUse:Read",
        hookEvent: "PostToolUse",
        toolUseID: "tool-1",
      },
    }),
  );
  assert.match(renderedText(container), /PostToolUse:Read: lint passed/);
});

test("appendEntry shows a hook system message collapsed, as its own item", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.h1,
      attachment: {
        type: "hook_system_message",
        content: "remember the tests",
        hookName: "Stop",
        hookEvent: "Stop",
        toolUseID: "stop-1",
      },
    }),
  );
  assert.match(renderedText(container), /^\s*Stop: remember the tests$/m);
});

test("conversation_reset clears the transcript and shows a banner", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantMessage([{ type: "text", text: "old content" }]));
  renderer.append({ type: "conversation_reset" } as unknown as SDKMessage);
  const text = renderedText(container);
  assert.doesNotMatch(text, /old content/);
  assert.match(text, /conversation reset/);
});

test("coalesced thinking folds and setShowThinking(true) reveals it", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "secret reasoning" }]),
  );
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "more reasoning" }]),
  );
  // Both toggles off, so the thinking-only messages fold.
  assert.doesNotMatch(renderedText(container), /secret reasoning/);
  assert.match(renderedText(container), /Thought.*\(ctrl\+o to expand\)/);
  renderer.setShowThinking(true);
  assert.match(renderedText(container), /secret reasoning/);
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "later reasoning" }]),
  );
  assert.match(renderedText(container), /later reasoning/);
  renderer.setShowThinking(false);
  assert.doesNotMatch(renderedText(container), /secret reasoning/);
  assert.doesNotMatch(renderedText(container), /later reasoning/);
});

test("a fold run joins thinking and counts tools, claude-style", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  const at = (seconds: number): string =>
    new Date(1700000000000 + seconds * 1000).toISOString();
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      timestamp: at(0),
      message: { role: "user", content: "read both files" },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a1,
      timestamp: at(2.21),
      message: {
        usage: {},
        id: "msg_103",
        content: [
          { type: "thinking", thinking: "hmm" },
          { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
        ],
        stop_reason: "tool_use",
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u2,
      timestamp: at(3),
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "r1", content: "a contents" },
        ],
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a2,
      timestamp: at(5.67),
      message: {
        usage: {},
        id: "msg_104",
        content: [
          { type: "thinking", thinking: "hmm more" },
          { type: "tool_use", id: "r2", name: "Read", input: { file: "b" } },
        ],
        stop_reason: "tool_use",
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u3,
      timestamp: at(6),
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "r2", content: "b contents" },
        ],
      },
    }),
  );
  // The two Reads fold in beside the thinking.
  assert.match(
    renderedText(container),
    /Thought, read 2 files \(ctrl\+o to expand\)/,
  );
  assert.doesNotMatch(renderedText(container), /a contents/);
});

const THINKING_AT_EPOCH = 1700000000000;

function atSeconds(seconds: number): string {
  return new Date(THINKING_AT_EPOCH + seconds * 1000).toISOString();
}

test("a resolved item's thinking seconds are its parent entry's delta, whatever arrives late", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setToolsExpanded(true);
  const thinkingEntry = (
    uuid: EntryId,
    parentUuid: EntryId,
    seconds: number,
  ): SessionEntry =>
    sessionEntry({
      type: "assistant",
      uuid,
      parentUuid,
      timestamp: atSeconds(seconds),
      message: {
        usage: {},
        id: `m-${uuid}`,
        content: [{ type: "thinking", thinking: "hmm" }],
        stop_reason: "end_turn",
      },
    });
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  appendEntry(renderer, thinkingEntry(ENTRY_ID.a1, ENTRY_ID.u1, 2));
  // u1's query frame, delivered after a1 (the two sides lag independently).
  renderer.append({
    type: "user",
    uuid: ENTRY_ID.u1,
    parent_tool_use_id: null,
    timestamp: atSeconds(0),
    message: { role: "user", content: "go" },
  } as unknown as SDKMessage);
  appendEntry(renderer, thinkingEntry(ENTRY_ID.a2, ENTRY_ID.a1, 5));
  // a2 measured from u1 would read 5s.
  renderer.setShowThinking(true);
  const text = renderedText(container);
  assert.match(text, /\(2s\)[\s\S]*\(3s\)/);
  assert.doesNotMatch(text, /\(5s\)/);
});

test("a message's thinking amounts show on its first thinking block only, a later block without a header", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  const thinkingEntry = (
    uuid: EntryId,
    parentUuid: EntryId,
    seconds: number,
  ): SessionEntry =>
    sessionEntry({
      type: "assistant",
      uuid,
      parentUuid,
      timestamp: atSeconds(seconds),
      message: {
        usage: {},
        id: "msg_1",
        content: [{ type: "thinking", thinking: `hmm ${uuid}` }],
        stop_reason: "end_turn",
      },
    });
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  appendEntry(renderer, thinkingEntry(ENTRY_ID.a1, ENTRY_ID.u1, 2));
  appendEntry(renderer, thinkingEntry(ENTRY_ID.a2, ENTRY_ID.a1, 5));
  const text = renderedText(container);
  // The second message's block is its text alone: no `Thought (3s)` header.
  assert.equal(
    text,
    `❯ go\n\n✻ Thought (2s)\n  hmm ${ENTRY_ID.a1}\n\n✻ hmm ${ENTRY_ID.a2}`,
  );
});

test("a pending thinking item takes its parent entry's delta once it resolves", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  const content = [{ type: "thinking", thinking: "hmm" }];
  renderer.append(assistantFrame(ENTRY_ID.a1, "msg_1", content));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      sessionEntry({
        type: "assistant",
        uuid: ENTRY_ID.a1,
        parentUuid: ENTRY_ID.u1,
        timestamp: atSeconds(4),
        message: { usage: {}, id: "msg_1", content, stop_reason: "end_turn" },
      }),
    ),
  );
  assert.match(renderedText(container), /\(4s\)/);
});

test("a thinking entry whose parent the transcript never saw shows no seconds", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a1,
      parentUuid: ENTRY_ID.unseen,
      timestamp: atSeconds(4),
      message: {
        usage: {},
        id: "msg_105",
        content: [{ type: "thinking", thinking: "hmm" }],
        stop_reason: "end_turn",
      },
    }),
  );
  const text = renderedText(container);
  assert.match(text, /hmm/);
  assert.doesNotMatch(text, /\(\d+s\)/);
});

test("running coalesced Reads say reading, then read once their results arrive", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
      { type: "tool_use", id: "r2", name: "Read", input: { file: "b" } },
    ]),
  );
  assert.match(renderedText(container), /Reading 2 files/);
  renderer.append(toolResultMessage("r1", "a contents"));
  renderer.append(toolResultMessage("r2", "b contents"));
  const text = renderedText(container);
  assert.match(text, /Read 2 files/);
  assert.doesNotMatch(text, /Reading/);
});

test("whitespace thinking is redacted thinking: a clause in its run", () => {
  const container = new Container();
  const renderer = new Transcript(container, [
    DEFAULT_SOURCE,
    parseShow("thinking=collapsed"),
  ]);
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
    ]),
  );
  renderer.append(toolResultMessage("r1", "a contents"));
  renderer.append(assistantMessage([{ type: "thinking", thinking: "  " }]));
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r2", name: "Read", input: { file: "b" } },
    ]),
  );
  renderer.append(toolResultMessage("r2", "b contents"));
  const text = renderedText(container);
  assert.match(text, /Read 2 files, thought/);
});

test("coalesced thinking beside visible text in one message draws nothing", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.append(
    assistantMessage([
      { type: "thinking", thinking: "" },
      { type: "text", text: "done" },
    ]),
  );
  const text = renderedText(container);
  assert.doesNotMatch(text, /Thought/);
  assert.match(text, /● done/);
});

test("error results and non-readOnly tools break fold runs", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([{ type: "tool_use", id: "r1", name: "Read", input: {} }]),
  );
  renderer.append(toolResultMessage("r1", "boom", true));
  // An error result renders the tool individually (no fold line).
  const text = renderedText(container);
  assert.doesNotMatch(text, /Read 1 file/);
  assert.match(text, /boom/);
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } },
    ]),
  );
  renderer.append(toolResultMessage("b1", "ok"));
  // Bash never folds: its header and generic summary render directly.
  assert.match(renderedText(container), /Bash\(ls\)/);
});

test("claude layout: Edit header (claude shows Update), Added/removed summary, expanded diff", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u0,
      cwd: "/repo",
      message: { role: "user", content: "edit the file" },
    }),
  );
  renderer.append(
    assistantMessage([
      {
        type: "tool_use",
        id: "e1",
        name: "Edit",
        input: {
          file_path: "/repo/src/a.ts",
          old_string: "old line",
          new_string: "new line one\nnew line two",
        },
      },
    ]),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.u1,
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "e1", content: "updated" },
        ],
      },
      toolUseResult: {
        structuredPatch: [
          {
            oldStart: 4,
            oldLines: 1,
            newStart: 4,
            newLines: 2,
            lines: ["-old line", "+new line one", "+new line two"],
          },
        ],
      },
    }),
  );
  // The diff renders beneath the summary in both toggle states, with
  // file-anchored numbers (old-file for -, new-file for +).
  const collapsed = renderedText(container);
  assert.match(collapsed, /Edit\(src\/a\.ts\)/);
  assert.match(collapsed, /Added 2 lines, removed 1 line/);
  assert.match(collapsed, /4 -old line/);
  assert.match(collapsed, /5 \+new line two/);
  renderer.setToolsExpanded(true);
  assert.match(renderedText(container), /5 \+new line two/);
});

test("banners keep their transcript position across fold rebuilds", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.addBanner({ text: "interrupted" });
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "reasoning" }]),
  );
  assert.match(renderedText(container), /interrupted/);
  renderer.setToolsExpanded(true);
  renderer.setToolsExpanded(false);
  const text = renderedText(container);
  assert.match(text, /interrupted/);
  assert.ok(text.indexOf("interrupted") < text.indexOf("Thought"));
});

test("claude chrome: ❯ gutter with styled prompt echo, ● assistant gutter, one-blank spacing", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    userMessage("keep **bold** and `code` markers verbatim in this prompt"),
  );
  renderer.append(assistantMessage([{ type: "text", text: "Sure thing" }]));
  const lines = container.render(40).map((line) =>
    line
      // eslint-disable-next-line no-control-regex
      .replaceAll(/\u001b\][^\u0007]*\u0007|\u001b\[[0-9;?]*[A-Za-z]/g, "")
      .trimEnd(),
  );
  // Inline markdown markers are consumed (claude 2.1.258 behavior) and the
  // wrap points follow the styled text.
  // The transcript keeps its first and last blocks' outer blank lines.
  assert.deepEqual(lines, [
    "",
    "❯ keep bold and code markers verbatim",
    "  in this prompt",
    "",
    "● Sure thing",
    "",
  ]);
  // The user band uses claude's exact colors: bg 237, ❯ gutter 246, text
  // 231, inline code 153; **bold** is SGR 1.
  const rawUserLine = container.render(40)[1]!;
  // eslint-disable-next-line no-control-regex
  assert.match(rawUserLine, /\u001b\[48;5;237m/);
  // eslint-disable-next-line no-control-regex
  assert.match(rawUserLine, /\u001b\[38;5;246m❯ /);
  // eslint-disable-next-line no-control-regex
  assert.match(rawUserLine, /\u001b\[38;5;231m/);
  // eslint-disable-next-line no-control-regex
  assert.match(rawUserLine, /\u001b\[1mbold\u001b\[22m/);
  // eslint-disable-next-line no-control-regex
  assert.match(rawUserLine, /\u001b\[38;5;153mcode\u001b\[38;5;231m/);
});

test("setToolsExpanded expands collapsed tool output", () => {
  const { renderer, container } = makeRenderer();
  const longOutput = Array.from({ length: 12 }, (_, i) => `line ${i}`).join(
    "\n",
  );
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "tool-2", name: "Bash", input: { cmd: "x" } },
    ]),
  );
  renderer.append(toolResultMessage("tool-2", longOutput));
  assert.doesNotMatch(renderedText(container), /line 11/);
  renderer.setToolsExpanded(true);
  assert.match(renderedText(container), /line 11/);
});

test("slash command with stdout renders a \u276f command block with \u2937 output", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginCommand,
      content:
        "<command-name>/login</command-name>\n            <command-message>login</command-message>\n            <command-args></command-args>",
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginOutput,
      parentUuid: ENTRY_ID.loginCommand,
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "\u276f /login");
  assert.match(lines[1]!, /\u2937 {2}Login successful/u);
});

test("output entry attaches to its parent command even when a pending item follows", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginCommand,
      content:
        "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
    }),
  );
  renderer.append(assistantMessage([{ type: "text", text: "hello" }]));
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginOutput,
      parentUuid: ENTRY_ID.loginCommand,
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "\u276f /login");
  assert.match(lines[1]!, /\u2937 {2}Login successful/u);
  assert.equal(lines.at(-1), "\u25cf hello");
});

test("showResolvedBoundary draws a full-width rule between the resolved and pending parts, also with nothing pending", () => {
  const container = new Container();
  const renderer = new Transcript(container, DEFAULT_POLICY, true);
  appendEntry(
    renderer,
    userEntry({ uuid: ENTRY_ID.r1, text: "resolved prompt" }),
  );
  const rule = "─".repeat(80);
  assert.equal(renderedText(container).split("\n").at(-1), rule);
  renderer.append(assistantMessage([{ type: "text", text: "pending" }]));
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "❯ resolved prompt");
  assert.equal(lines.at(-1), "● pending");
  assert.ok(lines.indexOf(rule) > 0 && lines.indexOf(rule) < lines.length - 1);
});

test("output entry with unknown parent renders standalone", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginCommand,
      content:
        "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginOutput,
      parentUuid: ENTRY_ID.prunedCommand,
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  // Its own item: a blank line separates it from the command, unlike an
  // attached output.
  assert.equal(renderedText(container), "❯ /login\n\n  ⤷  Login successful");
});

// A refused command's line is keyed by its prompt's uuid (`submitUuid`),
// while its output names the line's own uuid
// (tests/sdk/refused-slash-command.test.ts).
test("a refused command's output attaches under its line, drawn as the user's prompt", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginCommand,
      submitUuid: ENTRY_ID.o1,
      content: "/remote-control",
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginOutput,
      parentUuid: ENTRY_ID.loginCommand,
      content:
        "<local-command-stdout>/remote-control isn't available in this environment.</local-command-stdout>",
    }),
  );
  assert.equal(
    renderedText(container),
    "❯ /remote-control\n  ⤷  /remote-control isn't available in this environment.",
  );
});

test("/compact stdout attaches as the command's result line; 'No response requested.' is hidden", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(
    "<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>",
  );
  renderer.append(command);
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.compactOutput,
      parentUuid: command.uuid,
      content:
        "<local-command-stdout>Not enough messages to compact.</local-command-stdout>",
    }),
  );
  renderer.append(
    assistantMessage([{ type: "text", text: "No response requested." }]),
  );
  const lines = renderedText(container).split("\n");
  assert.deepEqual([lines[0], lines.length], ["\u276f /compact", 2]);
  assert.match(lines[1]!, /\u2937 {2}Not enough messages to compact\./u);
});

// Native claude records a `!` command as two bare user entries, the
// output naming its command by `parentUuid` (the shape of a real session,
// scripts/tui-parity `--session` capture, 2026-11-26).
test("bash passthrough: \u276f ! command with unescaped collapsed output under it", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.bashIn,
      message: {
        role: "user",
        content: "<bash-input>git show HEAD</bash-input>",
      },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.bashOut,
      parentUuid: ENTRY_ID.bashIn,
      message: {
        role: "user",
        content:
          "<bash-stdout>Author: A &lt;a@b.c&gt;</bash-stdout><bash-stderr></bash-stderr>",
      },
    }),
  );
  assert.equal(
    renderedText(container),
    "\u276f ! git show HEAD\n  \u2937  Author: A <a@b.c>",
  );
});

test("a command's empty output shows (no output)", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(
    "<command-name>/login</command-name><command-args></command-args>",
  );
  renderer.append(command);
  appendEntry(
    renderer,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: ENTRY_ID.loginOutput,
      parentUuid: command.uuid,
      content: "<local-command-stdout></local-command-stdout>",
    }),
  );
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "\u276f /login");
  assert.match(lines[1]!, /\u2937 {2}\(no output\)$/u);
});

// Render-once fixtures: the same assistant message as its query-stream
// frame (`stop_reason: null`) and as its file entry (final stop_reason),
// sharing the transcript uuid and the API message id.
function assistantFrame(
  uuid: EntryId,
  apiMessageId: string,
  content: unknown[],
): SDKMessage {
  return {
    type: "assistant",
    uuid,
    parent_tool_use_id: null,
    message: { id: apiMessageId, content, stop_reason: null, usage: NO_USAGE },
  } as unknown as SDKMessage;
}

function messageStart(apiMessageId: string): SDKMessage {
  nextUuid += 1;
  return {
    type: "stream_event",
    uuid: entryIdN(0x2000 + nextUuid),
    parent_tool_use_id: null,
    event: {
      type: "message_start",
      message: { id: apiMessageId, usage: NO_USAGE },
    },
  } as unknown as SDKMessage;
}

function messageStop(): SDKMessage {
  return {
    type: "stream_event",
    uuid: ENTRY_ID.streamStop,
    parent_tool_use_id: null,
    event: { type: "message_stop" },
  } as unknown as SDKMessage;
}

function textDelta(text: string): SDKMessage {
  return {
    type: "stream_event",
    uuid: ENTRY_ID.streamDelta,
    parent_tool_use_id: null,
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text },
    },
  } as unknown as SDKMessage;
}

/** The token count a boundary reports, the same on its frame and its
 *  entry; the rendered line shows it as `156k`. */
const BOUNDARY_PRE_TOKENS = 156_000;

/** Anchored at `anchorUuid` (its summary), or at itself when omitted. */
function boundaryFrame(uuid: EntryId, anchorUuid: EntryId = uuid): SDKMessage {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid,
    compact_metadata: {
      trigger: "manual",
      pre_tokens: BOUNDARY_PRE_TOKENS,
      preserved_messages: { anchor_uuid: anchorUuid, uuids: [] },
    },
  } as unknown as SDKMessage;
}

function anchoredBoundaryEntry(
  uuid: EntryId,
  anchorUuid: EntryId = uuid,
): SessionEntry {
  return boundaryEntry({ uuid, anchorUuid, preTokens: BOUNDARY_PRE_TOKENS });
}

const SUMMARY_TEXT = "## Summary\n\nAll the context.";

function summaryFrame(uuid: EntryId): SDKMessage {
  return {
    type: "user",
    uuid,
    parent_tool_use_id: null,
    message: { role: "user", content: SUMMARY_TEXT },
  } as unknown as SDKMessage;
}

const TEXT_A = "reply A";
const TEXT_B = "reply B";

/** The frame twin of `assistantEntry({ uuid, apiMessageId, text })`. */
function assistantTextFrame(
  uuid: EntryId,
  apiMessageId: string,
  text: string,
): SDKMessage {
  return assistantFrame(uuid, apiMessageId, [{ type: "text", text }]);
}

test("render-once: an assistant message renders once from whichever side arrives first", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_1", TEXT_A));
  appendEntry(
    frameFirst.renderer,
    assistantEntry({
      uuid: ENTRY_ID.a1,
      apiMessageId: "msg_1",
      text: TEXT_A,
    }),
  );
  assert.equal(renderedText(frameFirst.container), "● reply A");

  const entryFirst = makeRenderer();
  appendEntry(
    entryFirst.renderer,
    assistantEntry({
      uuid: ENTRY_ID.a1,
      apiMessageId: "msg_1",
      text: TEXT_A,
    }),
  );
  entryFirst.renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_1", TEXT_A));
  assert.equal(renderedText(entryFirst.container), "● reply A");
});

test("render-once: a compact boundary banners once from either side", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(boundaryFrame(ENTRY_ID.b1));
  appendEntry(frameFirst.renderer, anchoredBoundaryEntry(ENTRY_ID.b1));
  assert.equal(occurrences(frameFirst.container, "context compacted"), 1);

  const entryFirst = makeRenderer();
  appendEntry(entryFirst.renderer, anchoredBoundaryEntry(ENTRY_ID.b1));
  entryFirst.renderer.append(boundaryFrame(ENTRY_ID.b1));
  assert.equal(occurrences(entryFirst.container, "context compacted"), 1);
});

test("stream ownership is the API message id: file A → message_start A → file B → frame A", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    assistantEntry({
      uuid: ENTRY_ID.a1,
      apiMessageId: "msg_A",
      text: TEXT_A,
    }),
  );
  renderer.append(messageStart("msg_A"));
  renderer.append(textDelta("partial A"));
  // B's entry is not the open stream's owner: it renders whole, above the
  // pending stream, and leaves it alone.
  appendEntry(
    renderer,
    assistantEntry({
      uuid: ENTRY_ID.b1,
      apiMessageId: "msg_B",
      text: TEXT_B,
    }),
  );
  assert.match(renderedText(container), /partial A/);
  assert.match(renderedText(container), /reply B/);
  // A's frame takes its block out of its own stream, which stays open,
  // empty, below A's and B's items.
  renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_A", TEXT_A));
  assert.equal(renderedText(container), "● reply A\n\n● reply B");
  renderer.append(messageStop());
  assert.equal(renderedText(container), "● reply A\n\n● reply B");
});

test("resolve with the frame's entry updates its item in place without re-creating tool items", () => {
  const { renderer, container } = makeRenderer();
  const content = [
    { type: "text", text: "cut off" },
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
  ];
  renderer.append(assistantFrame(ENTRY_ID.a1, "msg_1", content));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      assistantEntry({
        uuid: ENTRY_ID.a1,
        apiMessageId: "msg_1",
        content,
        stopReason: "max_tokens",
      }),
    ),
  );
  assert.equal(occurrences(container, "cut off"), 1);
  assert.equal(occurrences(container, "Bash(ls)"), 1);
  assert.match(renderedText(container), /\[max_tokens\]\n {2}cut off/);
  // The tool item keeps its component but takes the entry's stop.
  assert.match(renderedText(container), /\[max_tokens\] Bash\(ls\)/);
});

test("an abnormal stop on a tool-only message begins the tool's call line", () => {
  const { renderer, container } = makeRenderer();
  const content = [
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
  ];
  appendEntry(
    renderer,
    assistantEntry({
      uuid: ENTRY_ID.a1,
      apiMessageId: "msg_1",
      content,
      stopReason: "max_tokens",
    }),
  );
  assert.match(renderedText(container), /\[max_tokens\] Bash\(ls\)/);
});

test("a user frame renders its prompt and resolves tool results; its entry renders nothing more", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
    ]),
  );
  const message = {
    role: "user",
    content: [
      { type: "text", text: "next question" },
      { type: "tool_result", tool_use_id: "t1", content: "listing" },
    ],
  };
  renderer.append({
    type: "user",
    uuid: ENTRY_ID.u1,
    parent_tool_use_id: null,
    message,
  } as unknown as SDKMessage);
  assert.match(renderedText(container), /listing/);
  assert.equal(renderedText(container).match(/next question/g)?.length, 1);
  appendEntry(
    renderer,
    sessionEntry({ type: "user", uuid: ENTRY_ID.u1, message }),
  );
  assert.equal(renderedText(container).match(/next question/g)?.length, 1);
});

test("the CLI's interrupt marker renders once as a notice, not a prompt, from its frame or its entry", () => {
  const message = {
    role: "user",
    content: [
      { type: "text", text: "[Request interrupted by user for tool use]" },
    ],
  };
  const frameFirst = makeRenderer();
  frameFirst.renderer.append({
    type: "user",
    uuid: ENTRY_ID.m1,
    parent_tool_use_id: null,
    message,
  } as unknown as SDKMessage);
  appendEntry(
    frameFirst.renderer,
    sessionEntry({ type: "user", uuid: ENTRY_ID.m1, message }),
  );
  const entryOnly = makeRenderer();
  appendEntry(
    entryOnly.renderer,
    sessionEntry({ type: "user", uuid: ENTRY_ID.m1, message }),
  );
  for (const { container } of [frameFirst, entryOnly]) {
    const text = renderedText(container);
    assert.equal(text.match(/\[Request interrupted by user/g)?.length, 1);
    assert.doesNotMatch(text, /❯/u);
  }
});

test("a compact summary renders once: the frame as its boundary's anchor, the entry by isCompactSummary", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(boundaryFrame(ENTRY_ID.b1, ENTRY_ID.cs1));
  frameFirst.renderer.append(summaryFrame(ENTRY_ID.cs1));
  const fromFrames = renderedText(frameFirst.container);
  assert.equal(occurrences(frameFirst.container, "context compacted"), 1);
  assert.equal(occurrences(frameFirst.container, "All the context."), 1);
  assert.doesNotMatch(fromFrames, /❯/u);
  appendEntry(
    frameFirst.renderer,
    anchoredBoundaryEntry(ENTRY_ID.b1, ENTRY_ID.cs1),
  );
  appendEntry(
    frameFirst.renderer,
    summaryEntry({ uuid: ENTRY_ID.cs1, text: SUMMARY_TEXT }),
  );
  assert.equal(renderedText(frameFirst.container), fromFrames);

  const entryFirst = makeRenderer();
  appendEntry(
    entryFirst.renderer,
    anchoredBoundaryEntry(ENTRY_ID.b1, ENTRY_ID.cs1),
  );
  appendEntry(
    entryFirst.renderer,
    summaryEntry({ uuid: ENTRY_ID.cs1, text: SUMMARY_TEXT }),
  );
  entryFirst.renderer.append(boundaryFrame(ENTRY_ID.b1, ENTRY_ID.cs1));
  entryFirst.renderer.append(summaryFrame(ENTRY_ID.cs1));
  assert.equal(renderedText(entryFirst.container), fromFrames);
});

test("a self-anchored boundary frame (no summary) expects none: the next user frame is a prompt", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(boundaryFrame(ENTRY_ID.b1));
  renderer.append(userMessage("a prompt after a rewind"));
  assert.match(renderedText(container), /❯ a prompt after a rewind/u);
});

test("only the anchor is the summary: a boundary frame's expectation lapses at the next user frame", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(boundaryFrame(ENTRY_ID.b1, ENTRY_ID.cs1));
  renderer.append(userMessage("not the summary"));
  renderer.append(summaryFrame(ENTRY_ID.cs1));
  assert.match(renderedText(container), /not the summary/);
  // Both user frames are prompts.
  assert.equal(occurrences(container, "❯"), 2);
});

test("a relinked summary entry renders as the summary under a boundary that is not its own", () => {
  // A later boundary preserves an earlier compaction's summary without
  // its boundary (session file: boundary f3e4b1fa self-anchored, next
  // entry 2dac0aa6 isCompactSummary parented on it).
  const { renderer, container } = makeRenderer();
  appendEntry(renderer, anchoredBoundaryEntry(ENTRY_ID.b2));
  appendEntry(
    renderer,
    summaryEntry({ uuid: ENTRY_ID.cs1, text: SUMMARY_TEXT }),
  );
  assert.match(renderedText(container), /All the context\./);
  assert.doesNotMatch(renderedText(container), /❯/u);
});

test("output-only frame then entry attaches the output once", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(
    "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
  );
  renderer.append(command);
  const output =
    "<local-command-stdout>Login successful</local-command-stdout>";
  renderer.append({
    type: "user",
    uuid: ENTRY_ID.o1,
    parent_tool_use_id: null,
    isReplay: true,
    message: { role: "user", content: output },
  } as unknown as SDKMessage);
  assert.doesNotMatch(renderedText(container), /Login successful/);
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.o1,
      parentUuid: command.uuid,
      message: { role: "user", content: output },
    }),
  );
  appendEntry(
    renderer,
    sessionEntry({
      type: "user",
      uuid: ENTRY_ID.o1,
      parentUuid: command.uuid,
      message: { role: "user", content: output },
    }),
  );
  assert.equal(renderedText(container), "❯ /login\n  ⤷  Login successful");
});

test("resolve: a frame's item moves into the resolved part and re-renders from its entry, ahead of every pending item", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_1", TEXT_A));
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      assistantEntry({
        uuid: ENTRY_ID.a1,
        apiMessageId: "msg_1",
        text: TEXT_A,
        stopReason: "max_tokens",
      }),
    ),
  );
  assert.equal(occurrences(container, "reply A"), 1);
  assert.equal(occurrences(container, "reply B"), 1);
  assert.match(
    renderedText(container),
    /\[max_tokens\]\n {2}reply A[\s\S]*reply B/,
  );
  // An entry without a frame lands at the end of the resolved part: after
  // a1, before the still-pending a2.
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a prompt" }),
    ),
  );
  assert.match(renderedText(container), /reply A[\s\S]*a prompt[\s\S]*reply B/);
});

test("resolve: an unkeyed banner joins the resolved part when nothing is pending, else waits behind the pending items", () => {
  const withNothingPending = makeRenderer();
  withNothingPending.renderer.addBanner({ text: "interrupted" });
  withNothingPending.renderer.append(
    assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B),
  );
  withNothingPending.renderer.resolve(
    resolvedNode(
      ENTRY_ID.u1,
      userEntry({ uuid: ENTRY_ID.u1, text: "a prompt" }),
    ),
  );
  assert.match(
    renderedText(withNothingPending.container),
    /interrupted[\s\S]*a prompt[\s\S]*reply B/,
  );

  const behindPending = makeRenderer();
  behindPending.renderer.append(
    assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B),
  );
  behindPending.renderer.addBanner({ text: "interrupted" });
  behindPending.renderer.resolve(
    resolvedNode(
      ENTRY_ID.u1,
      userEntry({ uuid: ENTRY_ID.u1, text: "a prompt" }),
    ),
  );
  assert.match(
    renderedText(behindPending.container),
    /a prompt[\s\S]*reply B[\s\S]*interrupted/,
  );
});

test("resolve: the moved prefix carries the unkeyed items after the keyed one and stops at the next keyed item", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_1", TEXT_A));
  renderer.addBanner({ text: "interrupted" });
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      assistantEntry({
        uuid: ENTRY_ID.a1,
        apiMessageId: "msg_1",
        text: TEXT_A,
      }),
    ),
  );
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a prompt" }),
    ),
  );
  assert.match(
    renderedText(container),
    /reply A[\s\S]*interrupted[\s\S]*a prompt[\s\S]*reply B/,
  );
});

test("resolve: a tool_use frame's tool item moves with its frame; the tool result's resolution moves nothing new", () => {
  const { renderer, container } = makeRenderer();
  const toolUse = [
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
  ];
  renderer.append(assistantFrame(ENTRY_ID.a1, "msg_1", toolUse));
  renderer.append(toolResultMessage("t1", "listing"));
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      assistantEntry({
        uuid: ENTRY_ID.a1,
        apiMessageId: "msg_1",
        content: toolUse,
      }),
    ),
  );
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a prompt" }),
    ),
  );
  assert.match(renderedText(container), /ls[\s\S]*a prompt[\s\S]*reply B/);
  renderer.resolve(resolvedNode(ENTRY_ID.r1, undefined));
  assert.match(renderedText(container), /ls[\s\S]*a prompt[\s\S]*reply B/);
});

test("message_stop on a stream nothing precedes releases the banners behind it", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(messageStart("msg_2"));
  renderer.append(textDelta("partial B"));
  renderer.addBanner({ text: "interrupted" });
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a2,
      assistantEntry({
        uuid: ENTRY_ID.a2,
        apiMessageId: "msg_2",
        text: TEXT_B,
      }),
    ),
  );
  // The stream, still open, holds the banner back from a2's resolution.
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a later prompt" }),
    ),
  );
  assert.match(
    renderedText(container),
    /reply B[\s\S]*a later prompt[\s\S]*interrupted/,
  );
  renderer.append(messageStop());
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u4,
      userEntry({ uuid: ENTRY_ID.u4, text: "a final prompt" }),
    ),
  );
  assert.match(
    renderedText(container),
    /reply B[\s\S]*a later prompt[\s\S]*interrupted[\s\S]*a final prompt/,
  );
});

test("resolve: an open stream stays pending and stops the prefix move; a file-only entry resolving meanwhile lands above it", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantTextFrame(ENTRY_ID.a1, "msg_1", TEXT_A));
  renderer.append(messageStart("msg_2"));
  renderer.append(textDelta("partial B"));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a1,
      assistantEntry({
        uuid: ENTRY_ID.a1,
        apiMessageId: "msg_1",
        text: TEXT_A,
      }),
    ),
  );
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a steer" }),
    ),
  );
  assert.match(
    renderedText(container),
    /reply A[\s\S]*a steer[\s\S]*partial B/,
  );
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.append(messageStop());
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a2,
      assistantEntry({
        uuid: ENTRY_ID.a2,
        apiMessageId: "msg_2",
        text: TEXT_B,
        stopReason: "max_tokens",
      }),
    ),
  );
  for (const text of ["reply A", "a steer", "reply B"]) {
    assert.equal(occurrences(container, text), 1, text);
  }
  assert.match(
    renderedText(container),
    /reply A[\s\S]*a steer[\s\S]*\[max_tokens\]\n {2}reply B/,
  );
});

test("resolve: an open stream with nothing pending is still pending; a banner after it moves with the last block's resolution", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(messageStart("msg_2"));
  renderer.append(textDelta("partial B"));
  renderer.addBanner({ text: "interrupted" });
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u1,
      userEntry({ uuid: ENTRY_ID.u1, text: "a prompt" }),
    ),
  );
  assert.match(
    renderedText(container),
    /a prompt[\s\S]*partial B[\s\S]*interrupted/,
  );
  renderer.append(assistantTextFrame(ENTRY_ID.a2, "msg_2", TEXT_B));
  renderer.append(messageStop());
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.a2,
      assistantEntry({
        uuid: ENTRY_ID.a2,
        apiMessageId: "msg_2",
        text: TEXT_B,
      }),
    ),
  );
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.u3,
      userEntry({ uuid: ENTRY_ID.u3, text: "a later prompt" }),
    ),
  );
  assert.match(
    renderedText(container),
    /a prompt[\s\S]*reply B[\s\S]*interrupted[\s\S]*a later prompt/,
  );
});

test("resolve: a user frame that rendered text still takes its entry's tool-result enrichment", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      {
        type: "tool_use",
        id: "e1",
        name: "Edit",
        input: {
          file_path: "/repo/src/a.ts",
          old_string: "old line",
          new_string: "new line one\nnew line two",
        },
      },
    ]),
  );
  const toolResult = {
    type: "tool_result",
    tool_use_id: "e1",
    content: "updated",
  };
  const frame = userMessage([{ type: "text", text: "and a note" }, toolResult]);
  renderer.append(frame);
  assert.match(renderedText(container), /and a note/);
  renderer.resolve(
    resolvedNode(
      asEntryId(frame.uuid!),
      sessionEntry({
        type: "user",
        uuid: frame.uuid,
        message: { role: "user", content: [toolResult] },
        toolUseResult: {
          structuredPatch: [
            {
              oldStart: 4,
              oldLines: 1,
              newStart: 4,
              newLines: 2,
              lines: ["-old line", "+new line one", "+new line two"],
            },
          ],
        },
      }),
    ),
  );
  const text = renderedText(container);
  assert.match(text, /4 -old line/);
  assert.equal(text.match(/and a note/g)?.length, 1);
});

test("fold hints follow a rebinding of the already-rendered transcript", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "tool-1", name: "Read", input: { file: "x" } },
      { type: "tool_use", id: "tool-2", name: "Read", input: { file: "y" } },
    ]),
  );
  renderer.append(toolResultMessage("tool-1", "contents"));
  renderer.append(toolResultMessage("tool-2", "contents"));
  assert.match(renderedText(container), /Read 2 files \(ctrl\+o to expand\)/);
  try {
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, {
        "app.tools.expand": "ctrl+e",
      }),
    );
    const rebound = renderedText(container);
    assert.match(rebound, /Read 2 files \(ctrl\+e to expand\)/);
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, { "app.tools.expand": [] }),
    );
    const unbound = renderedText(container);
    assert.match(unbound, /Read 2 files\s*$/mu);
  } finally {
    setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));
  }
});

test("compact summary: markdown at every level, through its element view", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(renderer, anchoredBoundaryEntry(ENTRY_ID.b1, ENTRY_ID.cs1));
  appendEntry(
    renderer,
    summaryEntry({ uuid: ENTRY_ID.cs1, text: SUMMARY_TEXT }),
  );
  for (const expanded of [false, true]) {
    renderer.setCompactSummaryExpanded(expanded);
    const text = renderedText(container);
    assert.match(text, /Summary/);
    assert.match(text, /All the context\./);
    // Markdown-rendered (heading marker stripped), not a \u276f prompt block.
    assert.doesNotMatch(text, /##/);
    assert.doesNotMatch(text, /\u276f/u);
  }
});

// Phase 3 (docs/specs/query-pending-list/phase-3-identity.md): a dequeue
// echo's user turn is one item that its entry re-renders in place.
test("resolve: a dequeue echo's user turn is replaced in place by its entry, keeping attached output and expansion", () => {
  const { renderer, container } = makeRenderer();
  const echo = userMessage(
    "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
  );
  renderer.append(echo);
  renderer.append({
    type: "system",
    subtype: "local_command_output",
    uuid: ENTRY_ID.o1,
    content: "Login successful",
  } as unknown as SDKMessage);
  renderer.setToolsExpanded(true);
  // The output's entry names its command (`parentUuid`): it moves under
  // it, and keeps its place through the command's own re-render.
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.o1,
      sessionEntry({
        type: "system",
        subtype: "local_command",
        uuid: ENTRY_ID.o1,
        parentUuid: echo.uuid,
        content:
          "<local-command-stdout>Login successful</local-command-stdout>",
      }),
    ),
  );
  assert.match(renderedText(container).split("\n")[1]!, /Login successful/);
  renderer.resolve(
    resolvedNode(
      asEntryId(echo.uuid!),
      sessionEntry({
        type: "user",
        uuid: echo.uuid,
        message: {
          role: "user",
          content:
            "<command-name>/login</command-name><command-message>login</command-message><command-args>--sso</command-args>",
        },
      }),
    ),
  );
  assert.equal(occurrences(container, "/login"), 1);
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "❯ /login --sso");
  assert.match(lines[1]!, /Login successful/);
  assert.equal(renderedText(container).match(/Login successful/g)?.length, 1);
  renderer.setToolsExpanded(false);
  assert.match(
    renderedText(container).split("\n")[1]!,
    /⤷ {2}Login successful/u,
  );
});

test("resolve: a refused command's echo is replaced by its line, and its output frame moves under it once", () => {
  const { renderer, container } = makeRenderer();
  const echo = userMessage("/remote-control");
  renderer.append(echo);
  const outputText = "/remote-control isn't available in this environment.";
  renderer.append({
    ...assistantMessage([{ type: "text", text: outputText }]),
    uuid: ENTRY_ID.loginOutput,
  } as SDKMessage);
  // The line's entry resolves the prompt's node (its owner node); its own
  // node resolves empty.
  renderer.resolve(
    resolvedNode(
      asEntryId(echo.uuid!),
      sessionEntry({
        type: "system",
        subtype: "local_command",
        uuid: ENTRY_ID.loginCommand,
        submitUuid: echo.uuid,
        content: "/remote-control",
      }),
    ),
  );
  renderer.resolve(resolvedNode(ENTRY_ID.loginCommand, undefined));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.loginOutput,
      sessionEntry({
        type: "system",
        subtype: "local_command",
        uuid: ENTRY_ID.loginOutput,
        parentUuid: ENTRY_ID.loginCommand,
        content: `<local-command-stdout>${outputText}</local-command-stdout>`,
      }),
    ),
  );
  assert.equal(
    renderedText(container),
    `❯ /remote-control\n  ⤷  ${outputText}`,
  );
});

test("resolve: a steer's echo is replaced by its queued_command attachment under the source uuid", () => {
  const { renderer, container } = makeRenderer();
  const steer = userMessage("also say QUEUD");
  renderer.append(steer);
  assert.match(renderedText(container), /also say QUEUD/);
  renderer.resolve(
    resolvedNode(
      asEntryId(steer.uuid!),
      sessionEntry({
        type: "attachment",
        uuid: ENTRY_ID.q1,
        attachment: {
          type: "queued_command",
          prompt: "also say QUEUED",
          source_uuid: steer.uuid,
        },
      }),
    ),
  );
  assert.equal(occurrences(container, "❯ also say QUEUED"), 1);
  assert.doesNotMatch(renderedText(container), /QUEUD/);
});

test("resolve: a merged run's echo is replaced by the entry's joined text", () => {
  const { renderer, container } = makeRenderer();
  const run = userMessage("first\nsecond");
  renderer.append(run);
  renderer.resolve(
    resolvedNode(
      asEntryId(run.uuid!),
      sessionEntry({
        type: "user",
        uuid: run.uuid,
        message: { role: "user", content: "first\nsecond\nthird" },
      }),
    ),
  );
  assert.match(renderedText(container), /first[\s\S]*second[\s\S]*third/);
  assert.equal(occurrences(container, "first"), 1);
});

test("batch defers the rebuild to its end and renders what per-change rebuilds do", () => {
  const messages = (): SDKMessage[] => [
    assistantMessage([{ type: "text", text: "before the reads" }]),
    assistantMessage([
      {
        type: "tool_use",
        id: "batch-r1",
        name: "Read",
        input: { file_path: "/a.ts" },
      },
    ]),
    toolResultMessage("batch-r1", "one"),
    assistantMessage([
      {
        type: "tool_use",
        id: "batch-r2",
        name: "Read",
        input: { file_path: "/b.ts" },
      },
    ]),
    toolResultMessage("batch-r2", "two"),
    assistantMessage([{ type: "text", text: "after the reads" }]),
  ];
  const transcriptRebuiltPerChange = makeRenderer();
  for (const message of messages()) {
    transcriptRebuiltPerChange.renderer.append(message);
  }
  const transcriptRebuiltOnce = makeRenderer();
  transcriptRebuiltOnce.renderer.batch(() => {
    for (const message of messages()) {
      transcriptRebuiltOnce.renderer.append(message);
    }
    assert.equal(renderedText(transcriptRebuiltOnce.container), "");
  });
  assert.equal(
    renderedText(transcriptRebuiltOnce.container),
    renderedText(transcriptRebuiltPerChange.container),
  );
  assert.match(renderedText(transcriptRebuiltOnce.container), /read 2 files/i);
});

test("one-line tools sit on consecutive lines; a collapsed neighbour brings a gap", () => {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("tool:Bash=one-line"),
  ]);
  const bash = (id: string, command: string): unknown => ({
    type: "tool_use",
    id,
    name: "Bash",
    input: { command },
  });
  renderer.append(assistantMessage([bash("b1", "ls")]));
  renderer.append(assistantMessage([bash("b2", "pwd")]));
  renderer.append(assistantMessage([{ type: "text", text: "Done" }]));
  const lines = renderedText(container).split("\n");
  const lsLineIndex = lines.findIndex((line) => line.includes("ls"));
  assert.match(lines[lsLineIndex + 1] ?? "", /pwd/);
  assert.equal(lines[lsLineIndex + 2], "");
  assert.match(lines[lsLineIndex + 3] ?? "", /Done/);
});

test("thinking after a tool in a run reads in lower case", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r1", name: "Read", input: { file_path: "a" } },
    ]),
  );
  renderer.append(toolResultMessage("r1", "a contents"));
  renderer.append(assistantMessage([{ type: "thinking", thinking: "hmm" }]));
  assert.match(renderedText(container), /Read 1 file, thought/);
});

test("redacted thinking alone is its summary line, without a hint; in a run it is a clause", () => {
  const redactedThinkingEntry = (
    entryId: EntryId = ENTRY_ID.a1,
    apiMessageId = "msg_1",
  ): SessionEntry =>
    assistantEntry({
      uuid: entryId,
      apiMessageId,
      content: [{ type: "thinking", thinking: "" }],
    });
  const defaultPolicyTranscript = makeRenderer();
  appendEntry(defaultPolicyTranscript.renderer, redactedThinkingEntry());
  // Its run's only clause: its one line, which has nothing above it.
  assert.equal(renderedText(defaultPolicyTranscript.container), "✻ Thought");
  appendEntry(
    defaultPolicyTranscript.renderer,
    redactedThinkingEntry(ENTRY_ID.a2, "msg_2"),
  );
  assert.equal(
    renderedText(defaultPolicyTranscript.container),
    "Thought (ctrl+o to expand)",
  );
  appendEntry(
    defaultPolicyTranscript.renderer,
    assistantEntry({
      uuid: ENTRY_ID.r1,
      apiMessageId: "msg_3",
      content: [
        { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
      ],
    }),
  );
  assert.match(
    renderedText(defaultPolicyTranscript.container),
    /^Thought, reading 1 file \(ctrl\+o to expand\)$/,
  );
  const collapsedThinkingTranscript = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("thinking-redacted=collapsed"),
  ]);
  appendEntry(collapsedThinkingTranscript.renderer, redactedThinkingEntry());
  assert.match(
    renderedText(collapsedThinkingTranscript.container),
    /^✻ Thought$/,
  );
});

function thinkingBlockStart(thinking: string): SDKMessage {
  return {
    type: "stream_event",
    uuid: ENTRY_ID.streamThinking,
    parent_tool_use_id: null,
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking, signature: "" },
    },
  } as unknown as SDKMessage;
}

test("a stream's coalesced thinking reads Thinking in its run until the frame says Thought", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  // A Read ahead of it, so the thinking's clause is not its run's only one.
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
    ]),
  );
  renderer.append(messageStart("msg_1"));
  renderer.append(thinkingBlockStart("hmm"));
  const streaming = renderedText(container);
  assert.match(streaming, /thinking/);
  assert.doesNotMatch(streaming, /hmm|thinking…|Thought/);
  renderer.append(
    assistantFrame(ENTRY_ID.a1, "msg_1", [
      { type: "thinking", thinking: "hmm" },
    ]),
  );
  const arrived = renderedText(container);
  assert.match(arrived, /thought/);
  assert.doesNotMatch(arrived, /thinking/);
});

test("a stream's thinking above coalesced has a Thinking… header without a count", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  renderer.append(messageStart("msg_1"));
  renderer.append(thinkingBlockStart("hmm"));
  const text = renderedText(container);
  assert.match(text, /Thinking…/);
  assert.match(text, /hmm/);
  assert.doesNotMatch(text, /tokens|Thought|ctrl\+t/);
});

test("a streamed thinking block before its first delta is not redacted", () => {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("thinking=collapsed"),
    parseShow("thinking-redacted=collapsed"),
  ]);
  renderer.append(messageStart("msg_1"));
  renderer.append(thinkingBlockStart(""));
  const text = renderedText(container);
  assert.match(text, /Thinking…/);
  assert.doesNotMatch(text, /redacted/);
});

test("a nested stream that started before its tool was known leaves the tool's nested items at its stop", () => {
  const { renderer, container } = makeRenderer();
  const nestedStreamEvent = (event: unknown): SDKMessage =>
    ({
      type: "stream_event",
      uuid: ENTRY_ID.streamNested,
      parent_tool_use_id: "task-1",
      event,
    }) as unknown as SDKMessage;
  renderer.append(
    nestedStreamEvent({
      type: "message_start",
      message: { id: "msg_nested", usage: NO_USAGE },
    }),
  );
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "task-1", name: "Task", input: {} },
    ]),
  );
  renderer.append(
    assistantMessage([{ type: "text", text: "subagent says hi" }], "task-1"),
  );
  renderer.append(nestedStreamEvent({ type: "message_stop" }));
  renderer.setToolsExpanded(true);
  assert.match(renderedText(container), /subagent says hi/);
});

/** Counts calls to `AssistantMessageComponent.coalescedClauses` (the run
 *  grouping's per-item question) while `body` runs. */
function clauseCallsDuring(body: () => void): number {
  const prototype = AssistantMessageComponent.prototype;
  const coalescedClauses = Object.getOwnPropertyDescriptor(
    prototype,
    "coalescedClauses",
  )!;
  let calls = 0;
  Object.defineProperty(prototype, "coalescedClauses", {
    ...coalescedClauses,
    value(this: AssistantMessageComponent) {
      calls += 1;
      return (
        coalescedClauses.value as AssistantMessageComponent["coalescedClauses"]
      ).call(this);
    },
  });
  try {
    body();
  } finally {
    Object.defineProperty(prototype, "coalescedClauses", coalescedClauses);
  }
  return calls;
}

test("a batch walks the items once and a render walks none", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  const count = 200;
  const loadCalls = clauseCallsDuring(() =>
    renderer.batch(() => {
      for (let index = 0; index < count; index += 1) {
        appendEntry(
          renderer,
          assistantEntry({
            uuid: entryIdN(0x1000 + index),
            apiMessageId: `m${index}`,
            content: [{ type: "thinking", thinking: "hmm", signature: "" }],
          }),
        );
      }
    }),
  );
  assert.ok(loadCalls <= 2 * count, `${loadCalls} clause calls`);
  container.render(80);
  assert.equal(
    clauseCallsDuring(() => container.render(80)),
    0,
  );
});

const LOGIN_COMMAND =
  "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>";

/** The session entry of a steered command's output, naming its command
 *  by `parentUuid`. */
function outputEntry(uuid: EntryId, parentUuid: EntryId, text: string) {
  return sessionEntry({
    type: "system",
    subtype: "local_command",
    uuid,
    parentUuid,
    content: `<local-command-stdout>${text}</local-command-stdout>`,
  });
}

function outputFrame(uuid: EntryId, text: string): SDKMessage {
  return {
    type: "system",
    subtype: "local_command_output",
    uuid,
    content: text,
  } as unknown as SDKMessage;
}

test("a live command output joins its command once resolved, whatever landed in between; resolving again changes nothing", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  renderer.append(assistantMessage([{ type: "text", text: "working on it" }]));
  renderer.append(outputFrame(ENTRY_ID.o1, "Login successful"));
  const beforeMove = renderedText(container).split("\n");
  assert.equal(beforeMove[0], "❯ /login");
  assert.doesNotMatch(beforeMove[1]!, /Login successful/);
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.o1,
      outputEntry(ENTRY_ID.o1, asEntryId(command.uuid!), "Login successful"),
    ),
  );
  const moved = renderedText(container);
  assert.match(moved.split("\n")[1]!, /⤷ {2}Login successful/u);
  assert.equal(occurrences(container, "Login successful"), 1);
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.o1,
      outputEntry(ENTRY_ID.o1, asEntryId(command.uuid!), "Login successful"),
    ),
  );
  assert.equal(renderedText(container), moved);
});

test("a slash command's output, live as an assistant frame, moves under its command once its entry resolves", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  // The frame shape of tests/sdk/slash-command-output.test.ts: it shares
  // its uuid with the output's system/local_command entry.
  const outputMessage = assistantMessage([
    { type: "text", text: "Login successful" },
  ]);
  renderer.append(outputMessage);
  assert.match(renderedText(container), /● Login successful/u);
  renderer.resolve(
    resolvedNode(
      asEntryId(outputMessage.uuid!),
      outputEntry(
        asEntryId(outputMessage.uuid!),
        asEntryId(command.uuid!),
        "Login successful",
      ),
    ),
  );
  assert.equal(renderedText(container), "❯ /login\n  ⤷  Login successful");
});

test("a command output stays apart under an unknown parent, or when its command already holds output", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(renderer, outputEntry(ENTRY_ID.o0, ENTRY_ID.nobody, "orphaned"));
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  renderer.append(outputFrame(ENTRY_ID.o1, "first"));
  renderer.resolve(
    resolvedNode(
      ENTRY_ID.o1,
      outputEntry(ENTRY_ID.o1, asEntryId(command.uuid!), "first"),
    ),
  );
  appendEntry(
    renderer,
    outputEntry(ENTRY_ID.o2, asEntryId(command.uuid!), "second"),
  );
  const lines = renderedText(container).split("\n");
  assert.match(lines[0]!, /⤷ {2}orphaned/u);
  const commandLine = lines.indexOf("❯ /login");
  assert.match(lines[commandLine + 1]!, /⤷ {2}first/u);
  assert.match(lines.slice(commandLine + 2).join("\n"), /⤷ {2}second/u);
});

test("any hook output of a known call renders under its tool, once from either arrival", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      {
        type: "tool_use",
        id: "tool-1",
        name: "Bash",
        input: { command: "ls" },
      },
    ]),
  );
  renderer.append(toolResultMessage("tool-1", "a.ts"));
  renderer.setToolsExpanded(true);
  const hookEntry = sessionEntry({
    type: "attachment",
    uuid: ENTRY_ID.h1,
    attachment: {
      type: "hook_system_message",
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseID: "tool-1",
      content: "listed by the hook",
    },
  });
  appendEntry(renderer, hookEntry);
  appendEntry(renderer, hookEntry);
  // Inside the tool's block, under its result.
  assert.equal(
    renderedText(container),
    "▸ Bash\n     ls\n  ⤷  a.ts\n  ⤷  PostToolUse:Bash: listed by the hook",
  );
});

test("an unknown call's hook output is its own item; a subagent's unknown result nests under its tool", () => {
  const { renderer, container } = makeRenderer();
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.h1,
      attachment: {
        type: "hook_system_message",
        hookName: "PostToolUse:Bash",
        hookEvent: "PostToolUse",
        toolUseID: "gone",
        content: "hook of a lost call",
      },
    }),
  );
  renderer.append(
    assistantMessage([
      {
        type: "tool_use",
        id: "task-1",
        name: "Agent",
        input: { prompt: "go" },
      },
    ]),
  );
  renderer.append({
    ...toolResultMessage("sub-unknown", "nested orphan"),
    parent_tool_use_id: "task-1",
  } as SDKMessage);
  assert.match(renderedText(container), /hook of a lost call/);
  // Nested: hidden with its collapsed tool, indented under it expanded.
  assert.doesNotMatch(renderedText(container), /nested orphan/);
  renderer.setToolsExpanded(true);
  assert.match(
    renderedText(container),
    /▸ Agent\n {5}go\n\n {4}nested orphan$/u,
  );
});

test("the toggles re-level an element item", () => {
  const { renderer, container } = makeRenderer();
  const output = Array.from({ length: 12 }, (_, index) => `line ${index}`);
  renderer.append(toolResultMessage("no-such-tool", output.join("\n")));
  const collapsed = renderedText(container);
  renderer.setToolsExpanded(true);
  const expanded = renderedText(container);
  assert.doesNotMatch(collapsed, /line 11/);
  assert.match(expanded, /line 11/);
});

test("an all-suppressed block's entry still leaves its stream, so the next block's frame takes out its own", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: ENTRY_ID.s,
      parent_tool_use_id: null,
      event,
    }) as unknown as SDKMessage;
  renderer.append(
    streamEvent({
      type: "message_start",
      message: { id: "msg_s", usage: NO_USAGE },
    }),
  );
  for (const [index, text] of ["", "visible"].entries()) {
    renderer.append(
      streamEvent({
        type: "content_block_start",
        index,
        content_block: { type: "text", text },
      }),
    );
  }
  appendEntry(
    renderer,
    assistantEntry({
      uuid: ENTRY_ID.s0,
      apiMessageId: "msg_s",
      text: "",
    }),
  );
  renderer.append(
    assistantFrame(ENTRY_ID.s1, "msg_s", [{ type: "text", text: "visible" }]),
  );
  assert.equal(renderedText(container), "● visible");
});

test("a one-line compact summary stacks with its one-line neighbours", () => {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("compact-summary=one-line"),
    parseShow("other=one-line"),
  ]);
  appendEntry(renderer, anchoredBoundaryEntry(ENTRY_ID.b1, ENTRY_ID.cs1));
  appendEntry(
    renderer,
    summaryEntry({ uuid: ENTRY_ID.cs1, text: SUMMARY_TEXT }),
  );
  appendEntry(
    renderer,
    sessionEntry({ type: "mode", uuid: ENTRY_ID.m1, mode: "plan" }),
  );
  assert.equal(
    renderedText(container),
    "context compacted (156k tokens, manual)\n\n  ## Summary All the context. (ctrl+o to expand)\n  plan",
  );
});

test("a message's second arrival stamps too: a pending thinking counts from the latest arrival", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  const content = [{ type: "text", text: "earlier" }];
  appendEntry(
    renderer,
    sessionEntry({
      type: "assistant",
      uuid: ENTRY_ID.a0,
      timestamp: atSeconds(0),
      message: { usage: {}, id: "msg_0", content, stop_reason: "end_turn" },
    }),
  );
  renderer.append(assistantFrame(ENTRY_ID.a0, "msg_0", content));
  renderer.append(
    assistantFrame(ENTRY_ID.a1, "msg_1", [
      { type: "thinking", thinking: "hmm" },
    ]),
  );
  // Under a second of thinking since the frame's arrival: no seconds; from
  // the entry's timestamp alone it would count years.
  assert.equal(renderedText(container), "● earlier\n\n✻ Thought\n  hmm");
});

test("an output's entry attached under its command claims the uuid: its later live frame adds nothing", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  appendEntry(
    renderer,
    outputEntry(ENTRY_ID.o1, asEntryId(command.uuid!), "Login successful"),
  );
  const attached = renderedText(container);
  assert.match(attached.split("\n")[1]!, /⤷ {2}Login successful/u);
  renderer.append(outputFrame(ENTRY_ID.o1, "Login successful"));
  assert.equal(renderedText(container), attached);
});

const INTERRUPT_FOR_TOOL = {
  type: "text",
  text: "[Request interrupted by user for tool use]",
};

/** A user message as its live frame and as its session entry. */
function userArrivals(
  uuid: EntryId,
  frameContent: unknown[],
  entryContent: unknown[],
): { frame: SDKMessage; entry: SessionEntry } {
  return {
    frame: {
      type: "user",
      uuid,
      parent_tool_use_id: null,
      message: { role: "user", content: frameContent },
    } as unknown as SDKMessage,
    entry: sessionEntry({
      type: "user",
      uuid,
      message: { role: "user", content: entryContent },
    }),
  };
}

for (const order of ["frame first", "entry first"] as const) {
  test(`an interrupt with a result, ${order}: the marker once, the entry's result on its tool`, () => {
    const { renderer, container } = makeRenderer();
    renderer.append(
      assistantMessage([
        {
          type: "tool_use",
          id: "tool-1",
          name: "Bash",
          input: { command: "sleep 9" },
        },
      ]),
    );
    const result = {
      type: "tool_result",
      tool_use_id: "tool-1",
      content: "Interrupted by the user",
      is_error: true,
    };
    // The frame first lacks the result its entry carries (enrichment).
    const { frame, entry } = userArrivals(
      ENTRY_ID.i1,
      order === "frame first"
        ? [INTERRUPT_FOR_TOOL]
        : [result, INTERRUPT_FOR_TOOL],
      [result, INTERRUPT_FOR_TOOL],
    );
    if (order === "frame first") {
      renderer.append(frame);
      appendEntry(renderer, entry);
    } else {
      appendEntry(renderer, entry);
      renderer.append(frame);
    }
    renderer.setToolsExpanded(true);
    assert.equal(occurrences(container, "[Request interrupted by user"), 1);
    assert.equal(occurrences(container, "Interrupted by the user"), 1);
    assert.doesNotMatch(renderedText(container), /❯/u);
  });

  test(`several unknown results under one uuid, ${order}: each shows once`, () => {
    const { renderer, container } = makeRenderer();
    const results = ["first", "second"].map((text, index) => ({
      type: "tool_result",
      tool_use_id: `gone-${index}`,
      content: `${text} orphan`,
    }));
    const { frame, entry } = userArrivals(ENTRY_ID.r1, results, results);
    if (order === "frame first") {
      renderer.append(frame);
      appendEntry(renderer, entry);
    } else {
      appendEntry(renderer, entry);
      renderer.append(frame);
    }
    renderer.setToolsExpanded(true);
    assert.equal(occurrences(container, "first orphan"), 1);
    assert.equal(occurrences(container, "second orphan"), 1);
  });
}

test("the interrupt marker and the boundary take their policy levels; an other entry is hidden by default", () => {
  const appendAll = (renderer: Transcript): void => {
    appendEntry(renderer, anchoredBoundaryEntry(ENTRY_ID.b1));
    appendEntry(
      renderer,
      sessionEntry({
        type: "user",
        uuid: ENTRY_ID.i1,
        message: { role: "user", content: [INTERRUPT_FOR_TOOL] },
      }),
    );
    appendEntry(
      renderer,
      sessionEntry({ type: "mode", uuid: ENTRY_ID.m1, mode: "plan" }),
    );
  };
  const shown = makeRenderer([DEFAULT_SOURCE, parseShow("other=collapsed")]);
  appendAll(shown.renderer);
  assert.equal(
    renderedText(shown.container),
    "context compacted (156k tokens, manual)\n\n  [Request interrupted by user for tool use]\n\n  plan",
  );
  const hidden = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("interrupt=hidden"),
    parseShow("compact-boundary=hidden"),
  ]);
  appendAll(hidden.renderer);
  assert.equal(renderedText(hidden.container), "");
});

test("a plain hook output raises its coalesced tool to the output's level", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      {
        type: "tool_use",
        id: "r1",
        name: "Read",
        input: { file_path: "/a.ts" },
      },
    ]),
  );
  renderer.append(toolResultMessage("r1", "contents"));
  assert.equal(renderedText(container), "▸ Read(/a.ts) → contents");
  appendEntry(
    renderer,
    sessionEntry({
      type: "attachment",
      uuid: ENTRY_ID.h1,
      attachment: {
        type: "hook_system_message",
        hookName: "PostToolUse:Read",
        hookEvent: "PostToolUse",
        toolUseID: "r1",
        content: "hook says",
      },
    }),
  );
  assert.equal(
    renderedText(container),
    "▸ Read(/a.ts)\n  ⤷  contents\n  ⤷  PostToolUse:Read: hook says",
  );
});

test("a thinking block's trailing blank lines are not drawn: one blank line before the next element", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([{ type: "thinking", thinking: "hmm\n\n" }]),
  );
  renderer.append(assistantMessage([{ type: "text", text: "done" }]));
  assert.equal(renderedText(container), "✻ Thought\n  hmm\n\n● done");
});
