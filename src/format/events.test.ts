import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentState, AgentEvent } from "../core/protocol/index.ts";
import { initialAgentState } from "../core/agent-state/index.ts";
import { EventFormatter } from "./events.ts";
import type { MessageFormatOptions, TailRecord } from "./types.ts";
import { DEFAULT_POLICY } from "../view/presentation-policy/index.ts";
import { entryIdN, testEntryId, testSessionId } from "../core/id-fixtures.ts";

const OPTIONS: MessageFormatOptions = {
  presentationPolicy: DEFAULT_POLICY,
  width: 120,
};

/** A prompt stamped `entryIdN(n)` — the uuid its entry and dequeue carry. */
function prompt(text: string, n: number): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
    uuid: entryIdN(n),
  };
}

function snapshotRecord(agentState: Partial<AgentState> = {}): TailRecord {
  return { snapshot: { ...initialAgentState(), ...agentState } };
}

function event(sdkEvent: AgentEvent): TailRecord {
  return { event: sdkEvent };
}

/** Concatenated incremental output — what `format events` writes. */
function format(records: TailRecord[]): string {
  const formatter = new EventFormatter(OPTIONS);
  let output = "";
  for (const record of records) {
    output += formatter.push(record);
  }
  return output + formatter.end();
}

test("snapshot renders a header with the observed fields", () => {
  const output = format([
    snapshotRecord({
      activity: "idle",
      model: "claude-fable-5",
      permissionMode: "auto",
      querySessionId: testSessionId("28972c69-0000-4000-8000-000000000000"),
    }),
  ]);
  assert.equal(
    output,
    "[snapshot: idle, model claude-fable-5, permissions auto, session 28972c69-0000-4000-8000-000000000000]\n",
  );
});

test("snapshot omits unobserved fields and lists queued prompts", () => {
  const output = format([
    snapshotRecord({
      activity: "pending",
      queuedMessages: [
        { entryId: entryIdN(3), message: prompt("queued text", 3) },
      ],
    }),
  ]);
  assert.equal(
    output,
    `[snapshot: pending]\n[queued ${entryIdN(3)}: queued text]\n`,
  );
});

test("queued prompts render one-line truncated, full at dequeue", () => {
  const long = `start ${"x".repeat(100)}`;
  const output = format([
    event({
      kind: "userMessageQueued",
      nodeId: entryIdN(10),
      message: prompt(long, 3),
    }),
    event({
      kind: "userMessageDequeued",
      delivery: "turn",
      entryIds: [entryIdN(3)],
    }),
  ]);
  const [queuedChunk, dequeuedChunk] = output.split("\n\n");
  const [queuedHeader, queuedLine] = queuedChunk!.split("\n");
  assert.equal(queuedHeader, `[event ${entryIdN(10)}]`);
  assert.match(
    queuedLine!,
    /^\[queued 0{7}3-0{4}-0{4}-0{4}-0{12}: start x+…\]$/u,
  );
  // The whole bracketed content truncates, so the line width is fixed
  // regardless of how wide the uuid prefix is.
  assert.equal(queuedLine!.length, "[]".length + 80);
  assert.equal(
    dequeuedChunk,
    `[event ${entryIdN(3)}]\n[dequeued (turn): ${entryIdN(3)}]\n== user ==\n${long}\n`,
  );
});

test("snapshot queued messages seed the dequeue store", () => {
  const output = format([
    snapshotRecord({
      queuedMessages: [
        { entryId: entryIdN(7), message: prompt("from snapshot", 7) },
      ],
    }),
    event({
      kind: "userMessageDequeued",
      delivery: "steer",
      entryIds: [entryIdN(7)],
    }),
  ]);
  assert.ok(
    output.endsWith(
      `[dequeued (steer): ${entryIdN(7)}]\n== user ==\nfrom snapshot\n`,
    ),
  );
});

test("a merged run's dequeue renders the one joined message", () => {
  const run = format([
    event({
      kind: "userMessageQueued",
      nodeId: entryIdN(11),
      message: prompt("first", 1),
    }),
    event({
      kind: "userMessageQueued",
      nodeId: entryIdN(12),
      message: prompt("second", 2),
    }),
    event({
      kind: "userMessageDequeued",
      delivery: "turn",
      entryIds: [entryIdN(1), entryIdN(2)],
    }),
  ]);
  assert.ok(
    run.endsWith(
      `[dequeued (turn): ${entryIdN(1)}, ${entryIdN(2)}]\n== user ==\nfirst\nsecond\n`,
    ),
  );
});

test("a new snapshot supersedes remembered queued messages", () => {
  const output = format([
    event({
      kind: "userMessageQueued",
      nodeId: entryIdN(11),
      message: prompt("stale", 1),
    }),
    snapshotRecord({ queuedMessages: [] }),
    event({
      kind: "userMessageDequeued",
      delivery: "turn",
      entryIds: [entryIdN(1)],
    }),
  ]);
  assert.ok(output.endsWith(`[dequeued (turn): ${entryIdN(1)}]\n`));
  assert.doesNotMatch(output, /== user ==/u);
});

test("control details with newlines or excess length are one-lined", () => {
  const output = format([
    event({
      kind: "controlApplied",
      nodeId: entryIdN(11),
      request: {
        type: "set-model",
        model: `spread\nover ${"x".repeat(100)}`,
      } as never,
    }),
  ]);
  assert.match(
    output,
    /^\[event [0-9a-f-]+\]\n\[control: set-model spread over x+…\]\n$/u,
  );
});

test("a dequeue of an unremembered uuid degrades to the annotation alone, under the run key", () => {
  const output = format([
    event({
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(1), entryIdN(2)],
    }),
  ]);
  assert.equal(
    output,
    `[event ${entryIdN(2)}]\n[dequeued (append): ${entryIdN(1)}, ${entryIdN(2)}]\n`,
  );
});

test("compact/interrupt/control events render one-liners under their stamped uuid", () => {
  const output = format([
    event({
      kind: "compactSent",
      nodeId: entryIdN(11),
      message: prompt("/compact", 1),
    }),
    event({ kind: "interruptSent", nodeId: entryIdN(12) }),
    event({
      kind: "controlApplied",
      nodeId: entryIdN(13),
      request: { type: "set-model", model: "claude-opus-4-8" },
    }),
    event({
      kind: "controlApplied",
      nodeId: entryIdN(14),
      request: { type: "reload-skills" },
    }),
    event({
      kind: "controlApplied",
      nodeId: entryIdN(15),
      request: {
        type: "set-mcp-servers",
        servers: { srv: { type: "stdio", command: "run" } },
      },
    }),
  ]);
  assert.equal(
    output,
    `[event ${entryIdN(11)}]\n[compact sent]\n\n[event ${entryIdN(12)}]\n[interrupt sent]\n\n` +
      `[event ${entryIdN(13)}]\n[control: set-model claude-opus-4-8]\n\n` +
      `[event ${entryIdN(14)}]\n[control: reload-skills]\n\n` +
      `[event ${entryIdN(15)}]\n[control: set-mcp-servers {"servers":{"srv":{"type":"stdio","command":"run"}}}]\n`,
  );
});

test("contextChanged renders its boundary, with the metadata of a seen boundary entry", () => {
  const boundaryId = testEntryId("28972c69-9dd5-4524-bb56-d8aaeb982094");
  const unseenId = testEntryId("aaaaaaaa-0000-4000-8000-000000000000");
  const output = format([
    event({
      kind: "contextChanged",
      nodeId: entryIdN(11),
      boundary: unseenId,
      leaf: null,
    }),
    event({
      kind: "sessionEntry",
      entry: {
        type: "system",
        subtype: "compact_boundary",
        uuid: boundaryId,
        compactMetadata: { trigger: "manual", preTokens: 1234 },
      },
      twinExpectation: "expected",
      leaf: { entryId: boundaryId },
      awaitingAnchors: [],
    }),
    event({
      kind: "contextChanged",
      nodeId: entryIdN(12),
      boundary: boundaryId,
      leaf: { entryId: boundaryId },
    }),
  ]);
  assert.equal(
    output,
    `[event ${entryIdN(11)}]\n[context changed: boundary ${unseenId}]\n\n` +
      `[event ${boundaryId}]\n[entry ${boundaryId} system/compact_boundary sdk twin leaf ${boundaryId}]\n\n` +
      `[event ${entryIdN(12)}]\n[context changed: boundary ${boundaryId}, manual, 1234 preTokens]\n`,
  );
});

test("sessionEntry renders identity only, untruncated", () => {
  const entryId = testEntryId("bbbbbbbb-0000-4000-8000-000000000000");
  const leafId = testEntryId("cccccccc-0000-4000-8000-000000000000");
  const output = format([
    event({
      kind: "sessionEntry",
      entry: {
        type: "attachment",
        uuid: entryId,
        attachment: { type: "queued_command", prompt: "x".repeat(200) },
      },
      twinExpectation: "none",
      leaf: { entryId: leafId },
      awaitingAnchors: [],
    }),
  ]);
  assert.equal(
    output,
    `[event ${entryId}]\n[entry ${entryId} attachment session-only leaf ${leafId}]\n`,
  );
});

test("sdkFrame events flow through the shared message renderer; a uuid-less message prints under its stamp", () => {
  const output = format([
    event({
      kind: "sdkFrame",
      nodeId: entryIdN(11),
      frame: {
        type: "assistant",
        message: {
          role: "assistant",
          model: "m",
          content: [{ type: "text", text: "hi" }],
          stop_reason: null,
        },
      } as never,
    }),
  ]);
  assert.equal(output, `[event ${entryIdN(11)}]\n== assistant ==\nhi\n`);
});

test("snapshot lists live tasks and pending asks, main before task, with the task suffix", () => {
  const request = {
    toolUseId: "toolu_main",
    toolName: "Bash",
    input: { command: "ls -la", description: "list" },
    arrivedAt: 0,
    suggestions: [],
  };
  const output = format([
    snapshotRecord({
      activity: "working",
      pendingPermissions: [request],
      tasks: [
        {
          taskId: "t1",
          description: "explore repo",
          background: true,
          status: "running",
          unresolvedToolUses: [],
          pendingPermissions: [
            {
              ...request,
              toolUseId: "toolu_task",
              toolName: "Read",
              input: { file_path: "/x" },
            },
          ],
        },
      ],
    }),
  ]);
  assert.equal(
    output,
    [
      "[snapshot: working]",
      "[task t1: explore repo]",
      "[pending permission toolu_main: Bash(list)]",
      "    ls -la",
      "[pending permission toolu_task: Read(/x) (task t1)]",
      "",
    ].join("\n"),
  );
});

test("permission events render one-liners with the resolution summarised", () => {
  const request = {
    toolUseId: "toolu_1",
    toolName: "ExitPlanMode",
    input: {},
    arrivedAt: 0,
    suggestions: [],
  };
  const output = format([
    event({ kind: "permissionRequested", nodeId: entryIdN(20), request }),
    event({
      kind: "permissionResolved",
      nodeId: entryIdN(21),
      toolUseId: "toolu_1",
      toolName: "Bash",
      resolution: {
        behavior: "allow",
        updatedPermissions: [
          { type: "setMode", mode: "acceptEdits", destination: "session" },
        ],
      },
    }),
    event({
      kind: "permissionResolved",
      nodeId: entryIdN(22),
      toolUseId: "toolu_1",
      toolName: "Bash",
      resolution: { behavior: "deny", message: "no" },
    }),
    event({
      kind: "permissionResolved",
      nodeId: entryIdN(23),
      toolUseId: "toolu_1",
      toolName: "Bash",
      resolution: { behavior: "cancelled" },
    }),
  ]);
  assert.equal(
    output,
    [
      `[event ${entryIdN(20)}]\n[permission requested toolu_1: ExitPlanMode]`,
      `[event ${entryIdN(21)}]\n[permission resolved toolu_1: allow + 1 permission updates]`,
      `[event ${entryIdN(22)}]\n[permission resolved toolu_1: deny: no]`,
      `[event ${entryIdN(23)}]\n[permission resolved toolu_1: cancelled]\n`,
    ].join("\n\n"),
  );
});

test("a snapshot's pending AskUserQuestion lists every question below the attributed line", () => {
  const output = format([
    snapshotRecord({
      activity: "working",
      pendingPermissions: [],
      tasks: [
        {
          taskId: "t1",
          description: "survey",
          background: true,
          status: "running",
          unresolvedToolUses: [],
          pendingPermissions: [
            {
              toolUseId: "toolu_q",
              toolName: "AskUserQuestion",
              input: {
                questions: [
                  {
                    question: "Cats or dogs?",
                    options: [{ label: "Cats" }, { label: "Dogs" }],
                  },
                  { question: "Which color?", options: [{ label: "Red" }] },
                ],
              },
              arrivedAt: 0,
              suggestions: [],
            },
          ],
        },
      ],
    }),
  ]);
  assert.equal(
    output,
    [
      "[snapshot: working]",
      "[task t1: survey]",
      "[pending permission toolu_q: AskUserQuestion (task t1)]",
      "   · Cats or dogs? (Cats / Dogs)",
      "   · Which color? (Red)",
      "",
    ].join("\n"),
  );
});

test("a pending AskUserQuestion shows its questions and option labels", () => {
  const output = format([
    event({
      kind: "permissionRequested",
      nodeId: entryIdN(20),
      request: {
        toolUseId: "toolu_q",
        toolName: "AskUserQuestion",
        input: {
          questions: [
            {
              question: "Cats or dogs?",
              options: [{ label: "Cats" }, { label: "Dogs" }],
            },
          ],
        },
        arrivedAt: 0,
        suggestions: [],
      },
    }),
  ]);
  assert.equal(
    output,
    [
      `[event ${entryIdN(20)}]`,
      "[permission requested toolu_q: AskUserQuestion]",
      "   · Cats or dogs? (Cats / Dogs)",
      "",
    ].join("\n"),
  );
});
