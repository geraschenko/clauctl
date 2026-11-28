import assert from "node:assert/strict";
import { subscriptionResolvedNode } from "../../core/resolution-buffer/resolved-node-fixtures.ts";
import { test } from "node:test";
import { initialAgentState } from "../../core/agent-state/index.ts";
import type { AgentEvent } from "../../core/protocol/index.ts";
import type { ResolvedNode } from "../../core/resolution-buffer/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { entryIdN } from "../../core/id-fixtures.ts";
import { UNKNOWN_TOOL_CALL } from "./element-builders.ts";
import { TranscriptElements } from "./transcript-elements.ts";

const historyNode = (entry: SessionEntry): ResolvedNode => ({
  kind: "history",
  entry,
});

const subscriptionNode = (n: number, events: AgentEvent[]): ResolvedNode =>
  subscriptionResolvedNode(entryIdN(n), events, initialAgentState());

const sessionEntryEvent = (entry: SessionEntry): AgentEvent => ({
  kind: "sessionEntry",
  entry,
  twinExpectation: "none",
  leaf: null,
  awaitingAnchors: [],
});

const promptEntry = (n: number, permissionMode?: string): SessionEntry => ({
  type: "user",
  uuid: entryIdN(n),
  message: { role: "user", content: `prompt ${n}` },
  ...(permissionMode === undefined ? {} : { permissionMode }),
});

const assistantEntry = (
  n: number,
  model: string,
  extra: Partial<SessionEntry> = {},
): SessionEntry => ({
  type: "assistant",
  uuid: entryIdN(n),
  message: {
    id: `msg_${n}`,
    role: "assistant",
    model,
    content: [{ type: "text", text: `reply ${n}` }],
    stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
  },
  ...extra,
});

const noCall = (): ToolCall | undefined => undefined;

test("a change of model gives a notice with the entry that shows it", () => {
  const transcriptElements = new TranscriptElements(noCall);
  // The first model seen is no change.
  assert.deepEqual(
    transcriptElements.push(historyNode(assistantEntry(1, "a"))).notices,
    [],
  );
  assert.deepEqual(
    transcriptElements.push(historyNode(assistantEntry(2, "a"))).notices,
    [],
  );
  const nodeElements = transcriptElements.push(
    historyNode(assistantEntry(3, "b")),
  );
  assert.deepEqual(nodeElements.notices, [
    { kind: "notice", notice: "modelChanged", from: "a", to: "b" },
  ]);
  assert.ok(nodeElements.entryElements.length > 0);
});

test("sidechain and synthetic assistant entries neither show nor reset the model", () => {
  const transcriptElements = new TranscriptElements(noCall);
  transcriptElements.push(historyNode(assistantEntry(1, "a")));
  assert.deepEqual(
    transcriptElements.push(
      historyNode(assistantEntry(2, "sub", { isSidechain: true })),
    ).notices,
    [],
  );
  assert.deepEqual(
    transcriptElements.push(historyNode(assistantEntry(3, "<synthetic>")))
      .notices,
    [],
  );
  assert.deepEqual(
    transcriptElements.push(historyNode(assistantEntry(4, "a"))).notices,
    [],
  );
});

test("a change of permission mode gives a notice on the prompt that shows it", () => {
  const transcriptElements = new TranscriptElements(noCall);
  assert.deepEqual(
    transcriptElements.push(historyNode(promptEntry(1, "default"))).notices,
    [],
  );
  // An entry without the field says nothing.
  assert.deepEqual(
    transcriptElements.push(historyNode(promptEntry(2))).notices,
    [],
  );
  assert.deepEqual(
    transcriptElements.push(historyNode(promptEntry(3, "acceptEdits"))).notices,
    [
      {
        kind: "notice",
        notice: "permissionModeChanged",
        from: "default",
        to: "acceptEdits",
      },
    ],
  );
});

test("history and subscription entries share one model and mode memory", () => {
  const transcriptElements = new TranscriptElements(noCall);
  transcriptElements.push(historyNode(assistantEntry(1, "a")));
  const nodeElements = transcriptElements.push(
    subscriptionNode(2, [sessionEntryEvent(assistantEntry(2, "b"))]),
  );
  assert.deepEqual(nodeElements.notices, [
    { kind: "notice", notice: "modelChanged", from: "a", to: "b" },
  ]);
  assert.ok(nodeElements.entryElements.length > 0);
});

test("an entry that records a notice gives it, from history as from a subscription", () => {
  const blockedPrompt: SessionEntry = {
    type: "system",
    subtype: "informational",
    level: "warning",
    content: "blocked",
    uuid: entryIdN(1),
  };
  const notices = [
    { kind: "notice", notice: "informational", content: "blocked" },
  ];
  assert.deepEqual(
    new TranscriptElements(noCall).push(historyNode(blockedPrompt)).notices,
    notices,
  );
  assert.deepEqual(
    new TranscriptElements(noCall).push(
      subscriptionNode(1, [sessionEntryEvent(blockedPrompt)]),
    ).notices,
    notices,
  );
  // The frame and entry of one node (a `possible` twin pair): one notice.
  const frame: AgentEvent = {
    kind: "sdkMessage",
    message: {
      type: "system",
      subtype: "informational",
      level: "warning",
      content: "blocked",
      uuid: entryIdN(1),
      session_id: entryIdN(9),
    },
  };
  assert.deepEqual(
    new TranscriptElements(noCall).push(
      subscriptionNode(1, [frame, sessionEntryEvent(blockedPrompt)]),
    ).notices,
    notices,
  );
});

test("a subscription node without an entry gives its events' notices", () => {
  const transcriptElements = new TranscriptElements(noCall);
  assert.deepEqual(transcriptElements.push(subscriptionNode(1, [])), {
    notices: [],
    entryElements: [],
  });
  assert.deepEqual(
    transcriptElements.push(
      subscriptionNode(2, [
        {
          kind: "permissionResolved",
          nodeId: entryIdN(2),
          toolUseId: "t1",
          toolName: "Bash",
          resolution: { behavior: "cancelled" },
        },
      ]),
    ),
    {
      notices: [
        {
          kind: "notice",
          notice: "permissionResolved",
          toolUseId: "t1",
          toolName: "Bash",
          resolution: { behavior: "cancelled" },
        },
      ],
      entryElements: [],
    },
  );
});

test("a tool result names its call from a pushed entry, else from frameCallOf", () => {
  const frameCall: ToolCall = { name: "Read", input: { file_path: "/f" } };
  const transcriptElements = new TranscriptElements((toolCallId) =>
    toolCallId === "frame" ? frameCall : undefined,
  );
  transcriptElements.push(
    historyNode(
      assistantEntry(1, "a", {
        message: {
          id: "msg_1",
          role: "assistant",
          model: "a",
          content: [
            {
              type: "tool_use",
              id: "entry",
              name: "Bash",
              input: { command: "ls" },
            },
          ],
          stop_reason: "tool_use",
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      }),
    ),
  );
  const resultCall = (n: number, toolUseId: string): unknown => {
    const element = transcriptElements
      .push(
        historyNode({
          type: "user",
          uuid: entryIdN(n),
          message: {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: toolUseId, content: "ok" },
            ],
          },
        }),
      )
      .entryElements.find((element) => element.kind === "toolResult");
    assert.ok(element?.kind === "toolResult");
    return element.call;
  };
  assert.deepEqual(resultCall(2, "entry"), {
    name: "Bash",
    input: { command: "ls" },
  });
  assert.deepEqual(resultCall(3, "frame"), frameCall);
  assert.deepEqual(resultCall(4, "unknown"), UNKNOWN_TOOL_CALL);
});
