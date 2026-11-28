// The recorded query/session pair in docs/derisk/stream-classification/
// captures/ pins two things: the classification table (spec, Classification)
// — for every uuid-carrying item the function's verdict equals what the other
// stream actually carried — and merge equivalence (spec, success criterion
// 3): folding the pair in any per-stream-ordered interleaving resolves every
// id, settles, and raises no anomaly.

import { testSessionId } from "./id-fixtures.ts";
import { newEntryId, asEntryId } from "./ids.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentState, AgentEvent } from "./protocol/index.ts";
import {
  expectsSdkTwin,
  expectsSessionTwin,
  initialAgentState,
  nextAgentState,
  settled,
} from "./agent-state/index.ts";
import { hasUuid, readSessionEntries } from "./session/file.ts";

const CAPTURES = new URL(
  "../../docs/derisk/stream-classification/captures/",
  import.meta.url,
);

const events: SDKMessage[] = readFileSync(new URL("events.jsonl", CAPTURES))
  .toString()
  .trimEnd()
  .split("\n")
  .map((line) => JSON.parse(line) as SDKMessage);
const entries = readSessionEntries(
  fileURLToPath(new URL("session.jsonl", CAPTURES)),
);

const queryUuids = new Set(events.map((message) => message.uuid));
const fileEntryIds = new Set(entries.map((entry) => entry.uuid));

test("expectsSessionTwin: a query message expects its twin iff the file carried its uuid", () => {
  assert.ok(events.length > 100);
  for (const message of events) {
    if (message.uuid === undefined) continue;
    assert.equal(
      expectsSessionTwin(message),
      fileEntryIds.has(asEntryId(message.uuid)) ? "expected" : "none",
      `${message.type}/${"subtype" in message ? message.subtype : "-"} ${message.uuid}`,
    );
  }
});

test("twinExpectation: a session entry expects its twin iff the query stream carried its uuid", () => {
  const stdout = entries.filter(
    (entry) =>
      entry.type === "user" &&
      typeof (entry.message as { content?: unknown }).content === "string" &&
      (entry.message as { content: string }).content.startsWith(
        "<local-command-stdout>",
      ),
  );
  assert.equal(
    stdout.length,
    1,
    "the pair should hold /compact's stdout entry",
  );
  for (const entry of entries.filter(hasUuid)) {
    assert.equal(
      expectsSdkTwin(entry),
      queryUuids.has(entry.uuid) ? "expected" : "none",
      `${entry.type}/${entry.subtype ?? "-"} ${entry.uuid}`,
    );
  }
});

// The recorded pair predates both `<synthetic>` assistant classes, so their
// rows are pinned on hand-built entries; tests/sdk/synthetic-assistant.test.ts
// checks the same verdicts against a live CLI.
test("twinExpectation: <synthetic> assistant entries split on isApiErrorMessage", () => {
  const synthetic = (text: string, isApiErrorMessage: boolean) => ({
    type: "assistant",
    uuid: newEntryId(),
    isApiErrorMessage,
    message: {
      role: "assistant",
      model: "<synthetic>",
      content: [{ type: "text", text }],
    },
  });
  assert.equal(
    expectsSdkTwin(synthetic("No response requested.", false)),
    "none",
    "the resume turn closer is session-only",
  );
  assert.equal(
    expectsSdkTwin(synthetic("API Error: 529 Overloaded", true)),
    "expected",
    "an API-error synthetic is shared",
  );
  assert.equal(
    expectsSdkTwin({
      type: "assistant",
      uuid: newEntryId(),
      message: {
        role: "assistant",
        model: "claude-haiku-4-5-20251001",
        content: [],
      },
    }),
    "expected",
    "a real assistant message is shared",
  );
});

// --- merge equivalence -------------------------------------------------------

const sessionId = testSessionId("42a85bcd-fc5b-46ee-ba69-39fa6be66287");
// As the hub publishes messages: a uuid-less one stamped.
const queryEvents: AgentEvent[] = events.map((message) => ({
  kind: "sdkMessage",
  message,
  ...(message.uuid === undefined ? { nodeId: newEntryId() } : {}),
}));
// As TrackedSessionLog publishes entries: classified, the entry itself the
// leaf, nothing awaiting an anchor (the pair has one ordinary compaction),
// a uuid-less one stamped.
const logEvents: AgentEvent[] = entries.map((entry) => ({
  kind: "sessionEntry",
  entry,
  twinExpectation: expectsSdkTwin(entry),
  leaf: hasUuid(entry) ? { entryId: entry.uuid } : null,
  awaitingAnchors: [],
  ...(hasUuid(entry) ? {} : { nodeId: newEntryId() }),
}));
const fileOpened: AgentEvent[] = [
  { kind: "querySessionChanged", sessionId },
  { kind: "sessionFileChanged", sessionId },
  { kind: "scanComplete", nodeId: newEntryId() },
];

function alternate(left: AgentEvent[], right: AgentEvent[]): AgentEvent[] {
  const merged: AgentEvent[] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (i < left.length) merged.push(left[i]!);
    if (i < right.length) merged.push(right[i]!);
  }
  return merged;
}

function foldWithoutAnomaly(sequence: AgentEvent[]): AgentState {
  let state = initialAgentState();
  for (const event of sequence) {
    state = nextAgentState(state, event);
    assert.equal(
      state.anomaly,
      undefined,
      `${event.kind}: ${JSON.stringify(state.anomaly)}`,
    );
  }
  return state;
}

for (const [name, sequence] of [
  ["query first", [...fileOpened, ...queryEvents, ...logEvents]],
  ["log first", [...fileOpened, ...logEvents, ...queryEvents]],
  ["alternating", [...fileOpened, ...alternate(queryEvents, logEvents)]],
] as const) {
  test(`merge equivalence, ${name}: every id resolves, settled, no anomaly`, () => {
    assert.equal(
      events.every((message) => message.session_id === sessionId),
      true,
    );
    const state = foldWithoutAnomaly([...sequence]);
    assert.equal(state.querySessionId, sessionId);
    assert.equal(state.fileSessionId, sessionId);
    assert.deepEqual(state.sessions[sessionId]?.merge.nodes, {});
    assert.equal(settled(state), true);
  });
}
