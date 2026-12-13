import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  acceptUserMessage,
  INITIAL_QUEUE_MODEL_STATE,
  observeSdkFrame,
  type QueueModelState,
} from "./queue-model.ts";
import type { AgentEvent } from "../protocol/index.ts";
import { entryIdN, nodeIdN } from "../id-fixtures.ts";

function userMessage(overrides: Partial<SDKUserMessage> = {}): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: "hello" },
    parent_tool_use_id: null,
    ...overrides,
  };
}

// The model only inspects `type`, `parent_tool_use_id`, an assistant frame's
// `message.id` and a user message's content blocks. Fixtures are top level
// unless built with `parentToolUseId`.
function assistantFrame(
  apiMessageId: string,
  parentToolUseId: string | null = null,
): SDKMessage {
  return {
    type: "assistant",
    message: { id: apiMessageId },
    parent_tool_use_id: parentToolUseId,
  } as unknown as SDKMessage;
}
// Every response of a test gets its own id unless the test is about blocks
// sharing one.
const assistant = assistantFrame("msg_a");
const streamEvent = {
  type: "stream_event",
  parent_tool_use_id: null,
} as unknown as SDKMessage;
const result = { type: "result" } as unknown as SDKMessage;
function toolResultMessage(parentToolUseId: string | null = null): SDKMessage {
  return {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
    },
    parent_tool_use_id: parentToolUseId,
  } as unknown as SDKMessage;
}
const toolResult = toolResultMessage();

interface Scenario {
  state: QueueModelState;
  events: AgentEvent[];
}

/** `message` is stamped `entryIdN(n)`, its queued event `stampN(n)`. */
function accept(
  scenario: Scenario,
  n: number,
  message: SDKUserMessage,
  isIdle: boolean,
): Scenario {
  const transition = acceptUserMessage(
    scenario.state,
    { ...message, uuid: entryIdN(n) },
    isIdle,
    nodeIdN(n),
  );
  return {
    state: transition.state,
    events: [...scenario.events, ...transition.events],
  };
}

function observeFrame(scenario: Scenario, message: SDKMessage): Scenario {
  const transition = observeSdkFrame(scenario.state, message);
  return {
    state: transition.state,
    events: [...scenario.events, ...transition.events],
  };
}

function start(): Scenario {
  return { state: INITIAL_QUEUE_MODEL_STATE, events: [] };
}

function dequeues(scenario: Scenario): AgentEvent[] {
  return scenario.events.filter(
    (event) => event.kind === "userMessageDequeued",
  );
}

test("idle accept: queued+dequeued pair, delivery turn", () => {
  const scenario = accept(start(), 1, userMessage(), true);
  assert.equal(scenario.events.length, 2);
  assert.deepEqual(scenario.events[0], {
    kind: "userMessageQueued",
    nodeId: nodeIdN(1),
    message: userMessage({ uuid: entryIdN(1) }),
  });
  assert.deepEqual(scenario.events[1], {
    kind: "userMessageDequeued",
    delivery: "turn",
    entryIds: [entryIdN(1)],
  });
  assert.deepEqual(scenario.state.queued, []);
});

test("idle accept of a no-query message dequeues as append", () => {
  const scenario = accept(
    start(),
    1,
    userMessage({ shouldQuery: false }),
    true,
  );
  assert.deepEqual(dequeues(scenario), [
    {
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(1)],
    },
  ]);
});

test("busy accept: queued only", () => {
  const scenario = accept(start(), 1, userMessage(), false);
  assert.equal(scenario.events.length, 1);
  assert.equal(scenario.events[0]!.kind, "userMessageQueued");
  assert.equal(scenario.state.queued.length, 1);
});

test("a queued event carries its own stamp; the prompt keeps its stamped uuid", () => {
  let scenario = accept(start(), 1, userMessage(), true);
  scenario = accept(scenario, 2, userMessage(), false);
  const queuedEvents = scenario.events.filter(
    (event) => event.kind === "userMessageQueued",
  );
  assert.deepEqual(
    queuedEvents.map((event) => event.nodeId),
    [nodeIdN(1), nodeIdN(2)],
  );
  assert.deepEqual(
    queuedEvents.map((event) => event.message.uuid),
    [entryIdN(1), entryIdN(2)],
  );
});

test("an unstamped message is rejected", () => {
  assert.throws(
    () =>
      acceptUserMessage(
        INITIAL_QUEUE_MODEL_STATE,
        userMessage(),
        true,
        nodeIdN(1),
      ),
    /no uuid/u,
  );
});

test("group demotion: marked demotables steer at assistant activity, one event each", () => {
  let scenario = accept(start(), 1, userMessage(), false); // default
  scenario = accept(scenario, 2, userMessage({ priority: "next" }), false);
  scenario = observeFrame(scenario, toolResult);
  assert.deepEqual(dequeues(scenario), []);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(2)] },
  ]);
  assert.deepEqual(scenario.state.queued, []);
});

test("later blocks of one response do not steer; the next response's first frame does", () => {
  let scenario = observeFrame(start(), assistantFrame("msg_1"));
  scenario = accept(scenario, 1, userMessage(), false);
  scenario = observeFrame(scenario, assistantFrame("msg_1")); // second tool_use block
  scenario = observeFrame(scenario, toolResult); // first of two results
  scenario = observeFrame(scenario, assistantFrame("msg_1")); // third block, filed interleaved
  scenario = observeFrame(scenario, streamEvent);
  assert.deepEqual(dequeues(scenario), []);
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistantFrame("msg_2"));
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
});

test("subagent frames neither mark nor steer", () => {
  let scenario = accept(start(), 1, userMessage(), false);
  scenario = observeFrame(scenario, toolResultMessage("toolu_task"));
  scenario = observeFrame(scenario, assistantFrame("msg_sub", "toolu_task"));
  assert.deepEqual(dequeues(scenario), []);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), []);
  scenario = observeFrame(scenario, toolResult); // the Task's own result
  scenario = observeFrame(scenario, assistantFrame("msg_next"));
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
});

test("a synthetic assistant (e.g. after /compact) is a response boundary", () => {
  let scenario = observeFrame(start(), assistantFrame("msg_1"));
  scenario = accept(scenario, 1, userMessage(), false);
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(
    scenario,
    assistantFrame("019a7d0e-3c2b-7f6a-9d4e-2b1c0a9f8e7d"),
  );
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
});

test("straggler: accepted between tool_result and the next response waits its own boundary", () => {
  let scenario = accept(start(), 1, userMessage(), false);
  scenario = observeFrame(scenario, toolResult);
  scenario = accept(scenario, 2, userMessage(), false); // the straggler
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
  // The straggler steers at the NEXT tool_result + response handoff.
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistantFrame("msg_b"));
  assert.deepEqual(dequeues(scenario).at(-1), {
    kind: "userMessageDequeued",
    delivery: "steer",
    entryIds: [entryIdN(2)],
  });
});

test("later and now are not demotable", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "later" }), false);
  scenario = accept(scenario, 2, userMessage({ priority: "now" }), false);
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), []);
});

test("same-priority merge: one dequeue carrying both uuids", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "later" }), false);
  scenario = accept(scenario, 2, userMessage({ priority: "later" }), false);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    {
      kind: "userMessageDequeued",
      delivery: "turn",
      entryIds: [entryIdN(1), entryIdN(2)],
    },
  ]);
  assert.deepEqual(scenario.state.queued, []);
});

test("c_perm drain order: now cuts ahead, then next, then later", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "next" }), false);
  scenario = accept(scenario, 2, userMessage({ priority: "later" }), false);
  scenario = accept(scenario, 3, userMessage({ priority: "now" }), false);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(3)] },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(1)] },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(2)] },
  ]);
});

test("no-query would-be-steer stays steer", () => {
  let scenario = accept(start(), 1, userMessage({ shouldQuery: false }), false);
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
});

test("no-query bucket dequeues as append at the result", () => {
  const scenario = observeFrame(
    accept(
      start(),
      1,
      userMessage({ priority: "later", shouldQuery: false }),
      false,
    ),
    result,
  );
  assert.deepEqual(dequeues(scenario), [
    {
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(1)],
    },
  ]);
});

test("an append at the head of a bucket is its own run; the querying member follows at the next result", () => {
  let scenario = accept(
    start(),
    1,
    userMessage({ priority: "later", shouldQuery: false }),
    false,
  );
  scenario = accept(scenario, 2, userMessage({ priority: "later" }), false);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    {
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(1)],
    },
  ]);
  assert.equal(scenario.state.queued.length, 1);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario).at(-1), {
    kind: "userMessageDequeued",
    delivery: "turn",
    entryIds: [entryIdN(2)],
  });
  assert.deepEqual(scenario.state.queued, []);
});

test("[Q, Q, A, Q] in one bucket drains as turn, append, turn over three results", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "later" }), false);
  scenario = accept(scenario, 2, userMessage({ priority: "later" }), false);
  scenario = accept(
    scenario,
    3,
    userMessage({ priority: "later", shouldQuery: false }),
    false,
  );
  scenario = accept(scenario, 4, userMessage({ priority: "later" }), false);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    {
      kind: "userMessageDequeued",
      delivery: "turn",
      entryIds: [entryIdN(1), entryIdN(2)],
    },
    {
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(3)],
    },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(4)] },
  ]);
  assert.deepEqual(scenario.state.queued, []);
});

test("a higher priority accepted mid-drain cuts ahead of the bucket's remaining runs", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "later" }), false);
  scenario = accept(
    scenario,
    2,
    userMessage({ priority: "later", shouldQuery: false }),
    false,
  );
  scenario = accept(scenario, 3, userMessage({ priority: "later" }), false);
  scenario = observeFrame(scenario, result); // run 1 (uuid 1) runs
  scenario = accept(scenario, 4, userMessage(), false); // default priority
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(1)] },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(4)] },
    {
      kind: "userMessageDequeued",
      delivery: "append",
      entryIds: [entryIdN(2)],
    },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(3)] },
  ]);
  assert.deepEqual(scenario.state.queued, []);
});

test("only a turn dequeues several uuids: steers and appends are runs of one", () => {
  let scenario = accept(start(), 1, userMessage({ shouldQuery: false }), false);
  scenario = accept(scenario, 2, userMessage({ shouldQuery: false }), false);
  scenario = accept(scenario, 3, userMessage(), false);
  scenario = accept(scenario, 4, userMessage(), false);
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  scenario = accept(
    scenario,
    5,
    userMessage({ priority: "later", shouldQuery: false }),
    false,
  );
  scenario = accept(
    scenario,
    6,
    userMessage({ priority: "later", shouldQuery: false }),
    false,
  );
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  for (const event of dequeues(scenario)) {
    assert.equal(event.kind, "userMessageDequeued");
    if (event.kind === "userMessageDequeued" && event.delivery !== "turn") {
      assert.equal(event.entryIds.length, 1, event.delivery);
    }
  }
  assert.equal(dequeues(scenario).length, 6);
});

test("a slash command mid-turn is not steered: it runs as its own turn at the result", () => {
  let scenario = accept(start(), 1, userMessage(), false); // steered
  scenario = accept(
    scenario,
    2,
    userMessage({ message: { role: "user", content: "/cost" } }),
    false,
  );
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(1)] },
  ]);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario).at(-1), {
    kind: "userMessageDequeued",
    delivery: "turn",
    entryIds: [entryIdN(2)],
  });
  assert.deepEqual(scenario.state.queued, []);
});

test("leading whitespace still makes a command; a leading zero-width space does not (tests/sdk/steer-slash-trim.test.ts)", () => {
  let scenario = accept(
    start(),
    1,
    userMessage({
      message: { role: "user", content: " /tmp/x is the target" },
    }),
    false,
  );
  scenario = accept(
    scenario,
    2,
    userMessage({
      message: { role: "user", content: "\u200b/tmp/x is the target" },
    }),
    false,
  ); // steered
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "steer", entryIds: [entryIdN(2)] },
  ]);
});

test("a /command in a text block is a command too: not steered, its own turn at the result", () => {
  let scenario = accept(
    start(),
    1,
    userMessage({
      message: {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: "" },
          },
          { type: "text", text: "/cost" },
        ],
      },
    }),
    false,
  );
  scenario = observeFrame(scenario, toolResult);
  scenario = observeFrame(scenario, assistant);
  assert.deepEqual(dequeues(scenario), []);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(1)] },
  ]);
});

test("[text, /command, text] in one bucket drains as three turns", () => {
  let scenario = accept(start(), 1, userMessage({ priority: "later" }), false);
  scenario = accept(
    scenario,
    2,
    userMessage({
      priority: "later",
      message: { role: "user", content: "/cost" },
    }),
    false,
  );
  scenario = accept(scenario, 3, userMessage({ priority: "later" }), false);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  scenario = observeFrame(scenario, result);
  assert.deepEqual(dequeues(scenario), [
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(1)] },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(2)] },
    { kind: "userMessageDequeued", delivery: "turn", entryIds: [entryIdN(3)] },
  ]);
  assert.deepEqual(scenario.state.queued, []);
});

test("result with an empty queue emits nothing", () => {
  const scenario = observeFrame(start(), result);
  assert.deepEqual(scenario.events, []);
});
