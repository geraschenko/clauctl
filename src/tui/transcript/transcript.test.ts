import assert from "node:assert/strict";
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
import { Transcript } from "./transcript.ts";
import { AssistantMessageComponent } from "../components/assistant-message.ts";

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
    uuid: `a-uuid-${nextUuid}`,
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
    uuid: `u-uuid-${nextUuid}`,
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

test("assistant text renders; a resolved Read folds by default and expands", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "text", text: "hello" },
      { type: "tool_use", id: "tool-1", name: "Read", input: { file: "x" } },
    ]),
  );
  renderer.append(toolResultMessage("tool-1", "file contents here"));
  const collapsed = renderedText(container);
  assert.match(collapsed, /hello/);
  assert.match(collapsed, /Read 1 file \(ctrl\+o to expand\)/);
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

test("append(user) with no visible text renders nothing", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(userMessage([{ type: "image", source: {} }]));
  assert.equal(renderedText(container), "");
});

test("stream events drive a streaming component that the assistant message finalizes", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: "s-uuid",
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
    assistantFrame("s1", "msg_s", [{ type: "text", text: "final text" }]),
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
      uuid: "s-uuid",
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
    assistantFrame("m1", "msg_m", [{ type: "text", text: "first block" }]),
  );
  textBlock(1, "second partial");
  // Item for block 0 ahead of the stream rendering block 1.
  assert.match(renderedText(container), /first block[\s\S]*second partial/);
  assert.equal(occurrences(container, "first block"), 1);
  renderer.append(
    assistantFrame("m2", "msg_m", [{ type: "text", text: "second block" }]),
  );
  renderer.append(streamEvent({ type: "message_stop" }));
  assert.equal(renderedText(container), "● first block\n\n● second block");
});

test("a block's entry ahead of its frame leaves the stream open for the rest of the response", () => {
  const { renderer, container } = makeRenderer();
  const streamEvent = (event: Record<string, unknown>): SDKMessage =>
    ({
      type: "stream_event",
      uuid: "s-uuid",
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
  renderer.appendEntry(
    assistantEntry("e1", "msg_e", [{ type: "text", text: "entry text" }]),
  );
  // The entry's item, then the stream, emptied of the entry's block.
  assert.equal(renderedText(container), "● entry text");
  renderer.append(
    assistantFrame("e1", "msg_e", [{ type: "text", text: "entry text" }]),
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

test("a subagent's expand hint is its call's, on the call line at one-line and collapsed", () => {
  for (const level of ["one-line", "collapsed"]) {
    const lines = taskWithSubagentText(level)
      .split("\n")
      .filter((line) => line !== "");
    assert.equal(lines.length, 1, level);
    assert.match(lines[0] ?? "", /Task.*\(ctrl\+o to expand\)/, level);
  }
});

test("a coalesced subagent call draws no hint line of its own", () => {
  const text = taskWithSubagentText("coalesced");
  assert.doesNotMatch(text, /▸|subagent says hi/);
  assert.equal(text.match(/ctrl\+o to expand/g)?.length ?? 0, 1);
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
      message: { role: "user", content: "replayed prompt" },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a1",
      message: {
        usage: {},
        id: "msg_101",
        content: [{ type: "tool_use", id: "tool-9", name: "Grep", input: {} }],
        stop_reason: "tool_use",
      },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u2",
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
  renderer.appendEntry(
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
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { preTokens: 156_000 },
    }),
  );
  renderer.appendEntry(
    sessionEntry({ type: "system", subtype: "compact_boundary" }),
  );
  const text = renderedText(container);
  assert.match(text, /context compacted \(156k tokens\)/);
  assert.match(text, /context compacted$/m);
});

test("appendEntry skips meta and sidechain entries", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "m1",
      isMeta: true,
      message: { role: "user", content: "meta noise" },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "s1",
      isSidechain: true,
      message: { role: "user", content: "sidechain noise" },
    }),
  );
  assert.equal(renderedText(container), "");
});

test("appendEntry renders a queued_command attachment as the user turn it was; other attachments render nothing", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "q1",
      attachment: { type: "queued_command", prompt: "also say QUEUED" },
    }),
  );
  const rendered = renderedText(container);
  assert.match(rendered, /❯ also say QUEUED/);
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "r1",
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
    renderer.appendEntry(
      sessionEntry({ type: "attachment", uuid, attachment: { type } }),
    );
  }
  const text = renderedText(container);
  assert.match(text, /^2×total_tokens_reminder, date_change/);
  assert.doesNotMatch(text, /^ {2}total_tokens_reminder/m);
});

test("appendEntry renders a hook_additional_context attachment once, under the tool it names, which then does not fold", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a1",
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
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
    uuid: "h1",
    attachment: {
      type: "hook_additional_context",
      content: [allowFeedbackContext("zebra feedback")],
      hookName: "PostToolUse:Read",
      hookEvent: "PostToolUse",
      toolUseID: "tool-1",
    },
  });
  renderer.appendEntry(hookEntry);
  renderer.appendEntry(hookEntry);
  const text = renderedText(container);
  assert.match(text, /^ {2}⤷ {2}zebra feedback$/mu, "no item of its own");
  assert.match(text, /^▸ Read\(\/tmp\/x\)$/mu, "unfolded");
  assert.doesNotMatch(text, /The user approved|PostToolUse/);
  assert.equal(text.split("zebra feedback").length, 2, "rendered once");
  assert.ok(text.indexOf("Read") < text.indexOf("zebra feedback"));
  // A plain context draws under its tool at the default policy's
  // one-line.
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "h2",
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
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "h1",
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
  // Both toggles off, so the thinking-only message folds.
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
      timestamp: at(0),
      message: { role: "user", content: "read both files" },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a1",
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u2",
      timestamp: at(3),
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "r1", content: "a contents" },
        ],
      },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a2",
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u3",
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
    uuid: string,
    parentUuid: string,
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  renderer.appendEntry(thinkingEntry("a1", "u1", 2));
  // u1's query frame, delivered after a1 (the two sides lag independently).
  renderer.append({
    type: "user",
    uuid: "u1",
    parent_tool_use_id: null,
    timestamp: atSeconds(0),
    message: { role: "user", content: "go" },
  } as unknown as SDKMessage);
  renderer.appendEntry(thinkingEntry("a2", "a1", 5));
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
    uuid: string,
    parentUuid: string,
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  renderer.appendEntry(thinkingEntry("a1", "u1", 2));
  renderer.appendEntry(thinkingEntry("a2", "a1", 5));
  const text = renderedText(container);
  // a2's block is its text alone: no `Thought (3s)` header.
  assert.equal(text, "❯ go\n\n  Thought (2s)\n  hmm a1\n\n  hmm a2");
});

test("a pending thinking item takes its parent entry's delta once it resolves", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
      timestamp: atSeconds(0),
      message: { role: "user", content: "go" },
    }),
  );
  const content = [{ type: "thinking", thinking: "hmm" }];
  renderer.append(assistantFrame("a1", "msg_1", content));
  renderer.resolve(
    "a1" as never,
    sessionEntry({
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      timestamp: atSeconds(4),
      message: { usage: {}, id: "msg_1", content, stop_reason: "end_turn" },
    }),
  );
  assert.match(renderedText(container), /\(4s\)/);
});

test("a thinking entry whose parent the transcript never saw shows no seconds", () => {
  const { renderer, container } = makeRenderer(THINKING_COALESCED);
  renderer.setShowThinking(true);
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a1",
      parentUuid: "unseen",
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

test("a running coalesced Read says reading, then read once its result arrives", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(
    assistantMessage([
      { type: "tool_use", id: "r1", name: "Read", input: { file: "a" } },
    ]),
  );
  assert.match(renderedText(container), /Reading 1 file/);
  renderer.append(toolResultMessage("r1", "a contents"));
  const text = renderedText(container);
  assert.match(text, /Read 1 file/);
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
  assert.doesNotMatch(text, /text redacted/);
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u0",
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "u1",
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
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-command",
      content:
        "<command-name>/login</command-name>\n            <command-message>login</command-message>\n            <command-args></command-args>",
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-output",
      parentUuid: "login-command",
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  const lines = renderedText(container).split("\n");
  assert.equal(lines[0], "\u276f /login");
  assert.match(lines[1]!, /\u2937 {2}Login successful/u);
});

test("output entry attaches to its parent command even when a pending item follows", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-command",
      content:
        "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
    }),
  );
  renderer.append(assistantMessage([{ type: "text", text: "hello" }]));
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-output",
      parentUuid: "login-command",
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
  renderer.appendEntry(userEntry("r1", "resolved prompt"));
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
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-command",
      content:
        "<command-name>/login</command-name><command-message>login</command-message><command-args></command-args>",
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-output",
      parentUuid: "pruned-command",
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  // Its own item: a blank line separates it from the command, unlike an
  // attached output.
  assert.equal(renderedText(container), "❯ /login\n\n  ⤷  Login successful");
});

test("/compact stdout attaches as the command's result line; 'No response requested.' is hidden", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(
    "<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>",
  );
  renderer.append(command);
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "compact-output",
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
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "bash-in",
      message: {
        role: "user",
        content: "<bash-input>git show HEAD</bash-input>",
      },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "bash-out",
      parentUuid: "bash-in",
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
  renderer.appendEntry(
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "login-output",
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
  uuid: string,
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

function assistantEntry(
  uuid: string,
  apiMessageId: string,
  content: unknown[],
  stopReason = "end_turn",
): SessionEntry {
  return sessionEntry({
    type: "assistant",
    uuid,
    message: { usage: {}, id: apiMessageId, content, stop_reason: stopReason },
  });
}

function messageStart(apiMessageId: string): SDKMessage {
  return {
    type: "stream_event",
    uuid: `stream-${apiMessageId}`,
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
    uuid: "stream-stop",
    parent_tool_use_id: null,
    event: { type: "message_stop" },
  } as unknown as SDKMessage;
}

function textDelta(text: string): SDKMessage {
  return {
    type: "stream_event",
    uuid: "stream-delta",
    parent_tool_use_id: null,
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text },
    },
  } as unknown as SDKMessage;
}

/** Anchored at `anchorUuid` (its summary), or at itself when omitted. */
function boundaryFrame(uuid: string, anchorUuid: string = uuid): SDKMessage {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid,
    compact_metadata: {
      trigger: "manual",
      pre_tokens: 156_000,
      preserved_messages: { anchor_uuid: anchorUuid, uuids: [] },
    },
  } as unknown as SDKMessage;
}

function boundaryEntry(uuid: string, anchorUuid: string = uuid): SessionEntry {
  return sessionEntry({
    type: "system",
    subtype: "compact_boundary",
    uuid,
    compactMetadata: {
      trigger: "manual",
      preTokens: 156_000,
      preservedMessages: { anchorUuid, uuids: [] },
    },
  });
}

const SUMMARY_TEXT = "## Summary\n\nAll the context.";

function summaryFrame(uuid: string): SDKMessage {
  return {
    type: "user",
    uuid,
    parent_tool_use_id: null,
    message: { role: "user", content: SUMMARY_TEXT },
  } as unknown as SDKMessage;
}

function summaryEntry(uuid: string): SessionEntry {
  return sessionEntry({
    type: "user",
    uuid,
    isCompactSummary: true,
    message: { role: "user", content: SUMMARY_TEXT },
  });
}

const TEXT_A = [{ type: "text", text: "reply A" }];
const TEXT_B = [{ type: "text", text: "reply B" }];

test("render-once: an assistant message renders once from whichever side arrives first", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(assistantFrame("a1", "msg_1", TEXT_A));
  frameFirst.renderer.appendEntry(assistantEntry("a1", "msg_1", TEXT_A));
  assert.equal(renderedText(frameFirst.container), "● reply A");

  const entryFirst = makeRenderer();
  entryFirst.renderer.appendEntry(assistantEntry("a1", "msg_1", TEXT_A));
  entryFirst.renderer.append(assistantFrame("a1", "msg_1", TEXT_A));
  assert.equal(renderedText(entryFirst.container), "● reply A");
});

test("render-once: a compact boundary banners once from either side", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(boundaryFrame("b1"));
  frameFirst.renderer.appendEntry(boundaryEntry("b1"));
  assert.equal(occurrences(frameFirst.container, "context compacted"), 1);

  const entryFirst = makeRenderer();
  entryFirst.renderer.appendEntry(boundaryEntry("b1"));
  entryFirst.renderer.append(boundaryFrame("b1"));
  assert.equal(occurrences(entryFirst.container, "context compacted"), 1);
});

test("stream ownership is the API message id: file A → message_start A → file B → frame A", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(assistantEntry("a1", "msg_A", TEXT_A));
  renderer.append(messageStart("msg_A"));
  renderer.append(textDelta("partial A"));
  // B's entry is not the open stream's owner: it renders whole, above the
  // pending stream, and leaves it alone.
  renderer.appendEntry(assistantEntry("b1", "msg_B", TEXT_B));
  assert.match(renderedText(container), /partial A/);
  assert.match(renderedText(container), /reply B/);
  // A's frame takes its block out of its own stream, which stays open,
  // empty, below A's and B's items.
  renderer.append(assistantFrame("a1", "msg_A", TEXT_A));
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
  renderer.append(assistantFrame("a1", "msg_1", content));
  renderer.resolve(
    "a1" as never,
    assistantEntry("a1", "msg_1", content, "max_tokens"),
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
  renderer.appendEntry(assistantEntry("a1", "msg_1", content, "max_tokens"));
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
    uuid: "u1",
    parent_tool_use_id: null,
    message,
  } as unknown as SDKMessage);
  assert.match(renderedText(container), /listing/);
  assert.equal(renderedText(container).match(/next question/g)?.length, 1);
  renderer.appendEntry(sessionEntry({ type: "user", uuid: "u1", message }));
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
    uuid: "m1",
    parent_tool_use_id: null,
    message,
  } as unknown as SDKMessage);
  frameFirst.renderer.appendEntry(
    sessionEntry({ type: "user", uuid: "m1", message }),
  );
  const entryOnly = makeRenderer();
  entryOnly.renderer.appendEntry(
    sessionEntry({ type: "user", uuid: "m1", message }),
  );
  for (const { container } of [frameFirst, entryOnly]) {
    const text = renderedText(container);
    assert.equal(text.match(/\[Request interrupted by user/g)?.length, 1);
    assert.doesNotMatch(text, /❯/u);
  }
});

test("a compact summary renders once: the frame as its boundary's anchor, the entry by isCompactSummary", () => {
  const frameFirst = makeRenderer();
  frameFirst.renderer.append(boundaryFrame("b1", "cs1"));
  frameFirst.renderer.append(summaryFrame("cs1"));
  const fromFrames = renderedText(frameFirst.container);
  assert.equal(occurrences(frameFirst.container, "context compacted"), 1);
  assert.equal(occurrences(frameFirst.container, "All the context."), 1);
  assert.doesNotMatch(fromFrames, /❯/u);
  frameFirst.renderer.appendEntry(boundaryEntry("b1", "cs1"));
  frameFirst.renderer.appendEntry(summaryEntry("cs1"));
  assert.equal(renderedText(frameFirst.container), fromFrames);

  const entryFirst = makeRenderer();
  entryFirst.renderer.appendEntry(boundaryEntry("b1", "cs1"));
  entryFirst.renderer.appendEntry(summaryEntry("cs1"));
  entryFirst.renderer.append(boundaryFrame("b1", "cs1"));
  entryFirst.renderer.append(summaryFrame("cs1"));
  assert.equal(renderedText(entryFirst.container), fromFrames);
});

test("a self-anchored boundary frame (no summary) expects none: the next user frame is a prompt", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(boundaryFrame("b1"));
  renderer.append(userMessage("a prompt after a rewind"));
  assert.match(renderedText(container), /❯ a prompt after a rewind/u);
});

test("only the anchor is the summary: a boundary frame's expectation lapses at the next user frame", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(boundaryFrame("b1", "cs1"));
  renderer.append(userMessage("not the summary"));
  renderer.append(summaryFrame("cs1"));
  assert.match(renderedText(container), /not the summary/);
  // Both user frames are prompts.
  assert.equal(occurrences(container, "❯"), 2);
});

test("a relinked summary entry renders as the summary under a boundary that is not its own", () => {
  // A later boundary preserves an earlier compaction's summary without
  // its boundary (session file: boundary f3e4b1fa self-anchored, next
  // entry 2dac0aa6 isCompactSummary parented on it).
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(boundaryEntry("b2"));
  renderer.appendEntry(summaryEntry("cs1"));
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
    uuid: "o1",
    parent_tool_use_id: null,
    isReplay: true,
    message: { role: "user", content: output },
  } as unknown as SDKMessage);
  assert.doesNotMatch(renderedText(container), /Login successful/);
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "o1",
      parentUuid: command.uuid,
      message: { role: "user", content: output },
    }),
  );
  renderer.appendEntry(
    sessionEntry({
      type: "user",
      uuid: "o1",
      parentUuid: command.uuid,
      message: { role: "user", content: output },
    }),
  );
  assert.equal(renderedText(container), "❯ /login\n  ⤷  Login successful");
});

// Resolution fixtures (see file comment of transcript.ts: resolved part,
// then pending part). `userEntry` has no frame in these tests: resolving
// it appends to the resolved part, so where it lands shows the boundary.
function userEntry(uuid: string, text: string): SessionEntry {
  return sessionEntry({
    type: "user",
    uuid,
    message: { role: "user", content: text },
  });
}

test("resolve: a frame's item moves into the resolved part and re-renders from its entry, ahead of every pending item", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantFrame("a1", "msg_1", TEXT_A));
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.resolve(
    "a1" as never,
    assistantEntry("a1", "msg_1", TEXT_A, "max_tokens"),
  );
  assert.equal(occurrences(container, "reply A"), 1);
  assert.equal(occurrences(container, "reply B"), 1);
  assert.match(
    renderedText(container),
    /\[max_tokens\]\n {2}reply A[\s\S]*reply B/,
  );
  // An entry without a frame lands at the end of the resolved part: after
  // a1, before the still-pending a2.
  renderer.resolve("u3" as never, userEntry("u3", "a prompt"));
  assert.match(renderedText(container), /reply A[\s\S]*a prompt[\s\S]*reply B/);
});

test("resolve: an unkeyed banner joins the resolved part when nothing is pending, else waits behind the pending items", () => {
  const withNothingPending = makeRenderer();
  withNothingPending.renderer.addBanner({ text: "interrupted" });
  withNothingPending.renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  withNothingPending.renderer.resolve(
    "u1" as never,
    userEntry("u1", "a prompt"),
  );
  assert.match(
    renderedText(withNothingPending.container),
    /interrupted[\s\S]*a prompt[\s\S]*reply B/,
  );

  const behindPending = makeRenderer();
  behindPending.renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  behindPending.renderer.addBanner({ text: "interrupted" });
  behindPending.renderer.resolve("u1" as never, userEntry("u1", "a prompt"));
  assert.match(
    renderedText(behindPending.container),
    /a prompt[\s\S]*reply B[\s\S]*interrupted/,
  );
});

test("resolve: the moved prefix carries the unkeyed items after the keyed one and stops at the next keyed item", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantFrame("a1", "msg_1", TEXT_A));
  renderer.addBanner({ text: "interrupted" });
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.resolve("a1" as never, assistantEntry("a1", "msg_1", TEXT_A));
  renderer.resolve("u3" as never, userEntry("u3", "a prompt"));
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
  renderer.append(assistantFrame("a1", "msg_1", toolUse));
  renderer.append(toolResultMessage("t1", "listing"));
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.resolve("a1" as never, assistantEntry("a1", "msg_1", toolUse));
  renderer.resolve("u3" as never, userEntry("u3", "a prompt"));
  assert.match(renderedText(container), /ls[\s\S]*a prompt[\s\S]*reply B/);
  renderer.resolve("r1" as never, undefined);
  assert.match(renderedText(container), /ls[\s\S]*a prompt[\s\S]*reply B/);
});

test("message_stop on a stream nothing precedes releases the banners behind it", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(messageStart("msg_2"));
  renderer.append(textDelta("partial B"));
  renderer.addBanner({ text: "interrupted" });
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.resolve("a2" as never, assistantEntry("a2", "msg_2", TEXT_B));
  // The stream, still open, holds the banner back from a2's resolution.
  renderer.resolve("u3" as never, userEntry("u3", "a later prompt"));
  assert.match(
    renderedText(container),
    /reply B[\s\S]*a later prompt[\s\S]*interrupted/,
  );
  renderer.append(messageStop());
  renderer.resolve("u4" as never, userEntry("u4", "a final prompt"));
  assert.match(
    renderedText(container),
    /reply B[\s\S]*a later prompt[\s\S]*interrupted[\s\S]*a final prompt/,
  );
});

test("resolve: an open stream stays pending and stops the prefix move; a file-only entry resolving meanwhile lands above it", () => {
  const { renderer, container } = makeRenderer();
  renderer.append(assistantFrame("a1", "msg_1", TEXT_A));
  renderer.append(messageStart("msg_2"));
  renderer.append(textDelta("partial B"));
  renderer.resolve("a1" as never, assistantEntry("a1", "msg_1", TEXT_A));
  renderer.resolve("u3" as never, userEntry("u3", "a steer"));
  assert.match(
    renderedText(container),
    /reply A[\s\S]*a steer[\s\S]*partial B/,
  );
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.append(messageStop());
  renderer.resolve(
    "a2" as never,
    assistantEntry("a2", "msg_2", TEXT_B, "max_tokens"),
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
  renderer.resolve("u1" as never, userEntry("u1", "a prompt"));
  assert.match(
    renderedText(container),
    /a prompt[\s\S]*partial B[\s\S]*interrupted/,
  );
  renderer.append(assistantFrame("a2", "msg_2", TEXT_B));
  renderer.append(messageStop());
  renderer.resolve("a2" as never, assistantEntry("a2", "msg_2", TEXT_B));
  renderer.resolve("u3" as never, userEntry("u3", "a later prompt"));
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
    frame.uuid as never,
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
    ]),
  );
  renderer.append(toolResultMessage("tool-1", "contents"));
  assert.match(renderedText(container), /Read 1 file \(ctrl\+o to expand\)/);
  try {
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, {
        "app.tools.expand": "ctrl+e",
      }),
    );
    const rebound = renderedText(container);
    assert.match(rebound, /Read 1 file \(ctrl\+e to expand\)/);
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, { "app.tools.expand": [] }),
    );
    const unbound = renderedText(container);
    assert.match(unbound, /Read 1 file\s*$/mu);
  } finally {
    setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));
  }
});

test("compact summary: markdown at every level, through its element view", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(boundaryEntry("b1", "cs1"));
  renderer.appendEntry(summaryEntry("cs1"));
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
    uuid: "o1",
    content: "Login successful",
  } as unknown as SDKMessage);
  renderer.setToolsExpanded(true);
  // The output's entry names its command (`parentUuid`): it moves under
  // it, and keeps its place through the command's own re-render.
  renderer.resolve(
    "o1" as never,
    sessionEntry({
      type: "system",
      subtype: "local_command",
      uuid: "o1",
      parentUuid: echo.uuid,
      content: "<local-command-stdout>Login successful</local-command-stdout>",
    }),
  );
  assert.match(renderedText(container).split("\n")[1]!, /Login successful/);
  renderer.resolve(
    echo.uuid as never,
    sessionEntry({
      type: "user",
      uuid: echo.uuid,
      message: {
        role: "user",
        content:
          "<command-name>/login</command-name><command-message>login</command-message><command-args>--sso</command-args>",
      },
    }),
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

test("resolve: a steer's echo is replaced by its queued_command attachment under the source uuid", () => {
  const { renderer, container } = makeRenderer();
  const steer = userMessage("also say QUEUD");
  renderer.append(steer);
  assert.match(renderedText(container), /also say QUEUD/);
  renderer.resolve(
    steer.uuid as never,
    sessionEntry({
      type: "attachment",
      uuid: "q1",
      attachment: {
        type: "queued_command",
        prompt: "also say QUEUED",
        source_uuid: steer.uuid,
      },
    }),
  );
  assert.equal(occurrences(container, "❯ also say QUEUED"), 1);
  assert.doesNotMatch(renderedText(container), /QUEUD/);
});

test("resolve: a merged run's echo is replaced by the entry's joined text", () => {
  const { renderer, container } = makeRenderer();
  const run = userMessage("first\nsecond");
  renderer.append(run);
  renderer.resolve(
    run.uuid as never,
    sessionEntry({
      type: "user",
      uuid: run.uuid,
      message: { role: "user", content: "first\nsecond\nthird" },
    }),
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
  const perChange = makeRenderer();
  for (const message of messages()) {
    perChange.renderer.append(message);
  }
  const batched = makeRenderer();
  batched.renderer.batch(() => {
    for (const message of messages()) {
      batched.renderer.append(message);
    }
    assert.equal(renderedText(batched.container), "");
  });
  assert.equal(
    renderedText(batched.container),
    renderedText(perChange.container),
  );
  assert.match(renderedText(batched.container), /read 2 files/i);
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
  const ls = lines.findIndex((line) => line.includes("ls"));
  assert.match(lines[ls + 1] ?? "", /pwd/);
  assert.equal(lines[ls + 2], "");
  assert.match(lines[ls + 3] ?? "", /Done/);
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

test("redacted thinking is a clause in its run, and above coalesced says so", () => {
  const redacted = (): SessionEntry =>
    assistantEntry("a1", "msg_1", [{ type: "thinking", thinking: "" }]);
  const coalesced = makeRenderer();
  coalesced.renderer.appendEntry(redacted());
  assert.match(renderedText(coalesced.container), /Thought/);
  assert.doesNotMatch(renderedText(coalesced.container), /text redacted/);
  const collapsed = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("thinking-redacted=collapsed"),
  ]);
  collapsed.renderer.appendEntry(redacted());
  assert.match(renderedText(collapsed.container), /Thought \(text redacted\)/);
});

function thinkingBlockStart(thinking: string): SDKMessage {
  return {
    type: "stream_event",
    uuid: "stream-thinking",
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
  renderer.append(messageStart("msg_1"));
  renderer.append(thinkingBlockStart("hmm"));
  const streaming = renderedText(container);
  assert.match(streaming, /Thinking/);
  assert.doesNotMatch(streaming, /hmm|Thinking…|Thought/);
  renderer.append(
    assistantFrame("a1", "msg_1", [{ type: "thinking", thinking: "hmm" }]),
  );
  const arrived = renderedText(container);
  assert.match(arrived, /Thought/);
  assert.doesNotMatch(arrived, /Thinking/);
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
      uuid: "stream-nested",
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
        renderer.appendEntry(
          assistantEntry(`u${index}`, `m${index}`, [
            { type: "thinking", thinking: "hmm", signature: "" },
          ]),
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
function outputEntry(uuid: string, parentUuid: string, text: string) {
  return sessionEntry({
    type: "system",
    subtype: "local_command",
    uuid,
    parentUuid,
    content: `<local-command-stdout>${text}</local-command-stdout>`,
  });
}

function outputFrame(uuid: string, text: string): SDKMessage {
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
  renderer.append(outputFrame("o1", "Login successful"));
  const beforeMove = renderedText(container).split("\n");
  assert.equal(beforeMove[0], "❯ /login");
  assert.doesNotMatch(beforeMove[1]!, /Login successful/);
  renderer.resolve(
    "o1" as never,
    outputEntry("o1", command.uuid!, "Login successful"),
  );
  const moved = renderedText(container);
  assert.match(moved.split("\n")[1]!, /⤷ {2}Login successful/u);
  assert.equal(occurrences(container, "Login successful"), 1);
  renderer.resolve(
    "o1" as never,
    outputEntry("o1", command.uuid!, "Login successful"),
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
    outputMessage.uuid!,
    outputEntry(outputMessage.uuid!, command.uuid!, "Login successful"),
  );
  assert.equal(renderedText(container), "❯ /login\n  ⤷  Login successful");
});

test("a command output stays apart under an unknown parent, or when its command already holds output", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(outputEntry("o0", "nobody", "orphaned"));
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  renderer.append(outputFrame("o1", "first"));
  renderer.resolve("o1" as never, outputEntry("o1", command.uuid!, "first"));
  renderer.appendEntry(outputEntry("o2", command.uuid!, "second"));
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
    uuid: "h1",
    attachment: {
      type: "hook_system_message",
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseID: "tool-1",
      content: "listed by the hook",
    },
  });
  renderer.appendEntry(hookEntry);
  renderer.appendEntry(hookEntry);
  // Inside the tool's block, under its result.
  assert.equal(
    renderedText(container),
    "▸ Bash\n     ls\n  ⤷  a.ts\n  ⤷  PostToolUse:Bash: listed by the hook",
  );
});

test("an unknown call's hook output is its own item; a subagent's unknown result nests under its tool", () => {
  const { renderer, container } = makeRenderer();
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "h1",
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
      uuid: "s-uuid",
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
  renderer.appendEntry(
    assistantEntry("s0", "msg_s", [{ type: "text", text: "" }]),
  );
  renderer.append(
    assistantFrame("s1", "msg_s", [{ type: "text", text: "visible" }]),
  );
  assert.equal(renderedText(container), "● visible");
});

test("a one-line compact summary stacks with its one-line neighbours", () => {
  const { renderer, container } = makeRenderer([
    DEFAULT_SOURCE,
    parseShow("compact-summary=one-line"),
    parseShow("other=one-line"),
  ]);
  renderer.appendEntry(boundaryEntry("b1", "cs1"));
  renderer.appendEntry(summaryEntry("cs1"));
  renderer.appendEntry(
    sessionEntry({ type: "mode", uuid: "m1", mode: "plan" }),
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
  renderer.appendEntry(
    sessionEntry({
      type: "assistant",
      uuid: "a0",
      timestamp: atSeconds(0),
      message: { usage: {}, id: "msg_0", content, stop_reason: "end_turn" },
    }),
  );
  renderer.append(assistantFrame("a0", "msg_0", content));
  renderer.append(
    assistantFrame("a1", "msg_1", [{ type: "thinking", thinking: "hmm" }]),
  );
  // Under a second of thinking since the frame's arrival: no seconds; from
  // the entry's timestamp alone it would count years.
  assert.equal(renderedText(container), "● earlier\n\n  Thought\n  hmm");
});

test("an output's entry attached under its command claims the uuid: its later live frame adds nothing", () => {
  const { renderer, container } = makeRenderer();
  const command = userMessage(LOGIN_COMMAND);
  renderer.append(command);
  renderer.appendEntry(outputEntry("o1", command.uuid!, "Login successful"));
  const attached = renderedText(container);
  assert.match(attached.split("\n")[1]!, /⤷ {2}Login successful/u);
  renderer.append(outputFrame("o1", "Login successful"));
  assert.equal(renderedText(container), attached);
});

const INTERRUPT_FOR_TOOL = {
  type: "text",
  text: "[Request interrupted by user for tool use]",
};

/** A user message as its live frame and as its session entry. */
function userArrivals(
  uuid: string,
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
      "i1",
      order === "frame first"
        ? [INTERRUPT_FOR_TOOL]
        : [result, INTERRUPT_FOR_TOOL],
      [result, INTERRUPT_FOR_TOOL],
    );
    if (order === "frame first") {
      renderer.append(frame);
      renderer.appendEntry(entry);
    } else {
      renderer.appendEntry(entry);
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
    const { frame, entry } = userArrivals("r1", results, results);
    if (order === "frame first") {
      renderer.append(frame);
      renderer.appendEntry(entry);
    } else {
      renderer.appendEntry(entry);
      renderer.append(frame);
    }
    renderer.setToolsExpanded(true);
    assert.equal(occurrences(container, "first orphan"), 1);
    assert.equal(occurrences(container, "second orphan"), 1);
  });
}

test("the interrupt marker and the boundary take their policy levels; an other entry is hidden by default", () => {
  const appendAll = (renderer: Transcript): void => {
    renderer.appendEntry(boundaryEntry("b1"));
    renderer.appendEntry(
      sessionEntry({
        type: "user",
        uuid: "i1",
        message: { role: "user", content: [INTERRUPT_FOR_TOOL] },
      }),
    );
    renderer.appendEntry(
      sessionEntry({ type: "mode", uuid: "m1", mode: "plan" }),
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
  assert.equal(renderedText(container), "Read 1 file (ctrl+o to expand)");
  renderer.appendEntry(
    sessionEntry({
      type: "attachment",
      uuid: "h1",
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
