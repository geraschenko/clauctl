/**
 * Unacknowledged notices (docs/session-views.md, "Unacknowledged
 * notices"): what a transcript rebuild draws again, and what the user's
 * actions acknowledge.
 */

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  announcedA,
  contextChanged,
  dequeueEvent,
  entryEvent,
  fileOpenA,
  init,
  queueEvent,
  rescan,
  scanComplete,
  sdkFrameEvent,
  SESSION_ID_A,
} from "../../core/agent-state/agent-event-fixtures.ts";
import { entryIdN } from "../../core/id-fixtures.ts";
import { permissionRequestOf } from "../../core/protocol-server/index.ts";
import type {
  AgentEvent,
  TrackerAnomalyEvent,
} from "../../core/protocol/index.ts";
import { KEY } from "../../test-support/keys.ts";
import {
  attachModeUnderTest,
  transcriptLines,
  type ModeUnderTest,
} from "./tests/mode-under-test.ts";
import { assistantEntry } from "../../core/session/entry-fixtures.ts";

/** Anomaly report `n`, its node `entryIdN(n)` on `stream`. */
const trackerAnomalyEvent = (
  n: number,
  stream: TrackerAnomalyEvent["stream"] = "session",
): TrackerAnomalyEvent => ({
  kind: "trackerAnomaly",
  nodeId: entryIdN(n),
  stream,
  anomaly: { kind: "awaiting-anchor", detail: `anomaly ${n}` },
  bundlePath: `/bundle-${n}`,
});

/** The transcript's lines, each anomaly notice reduced to `anomaly <n>`
 *  (a notice wraps over two lines; its second names no anomaly). */
const linesWithAnomalies = ({ parts }: ModeUnderTest): string[] =>
  transcriptLines(parts()).flatMap((line) => {
    if (line.startsWith("(")) return [];
    const anomaly = /tracker anomaly (anomaly \d+)/.exec(line);
    return [anomaly === null ? line : anomaly[1]!];
  });

const fileEntry = (n: number, text: string, parent?: number): AgentEvent =>
  entryEvent(
    assistantEntry({
      uuid: entryIdN(n),
      text,
      parentUuid: parent === undefined ? undefined : entryIdN(parent),
    }),
    "none",
  );

const streamedFrame = (n: number, text: string): AgentEvent =>
  sdkFrameEvent("assistant", {
    uuid: entryIdN(n),
    message: {
      id: `msg-${entryIdN(n)}`,
      role: "assistant",
      model: "model-a",
      content: [{ type: "text", text }],
      stop_reason: null,
      usage: { input_tokens: 5, output_tokens: 7 },
    },
  });

/** Entries 1 and 2 with anomaly 60 between them. */
function modeWithAnomaly(t: TestContext): ModeUnderTest {
  const modeUnderTest = attachModeUnderTest(t, announcedA, []);
  modeUnderTest.deliver(
    ...fileOpenA,
    init,
    fileEntry(1, "file one"),
    trackerAnomalyEvent(60),
    fileEntry(2, "file two", 1),
  );
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "anomaly 60",
    "● file two",
  ]);
  return modeUnderTest;
}

function submitPrompt({ sendKeys }: ModeUnderTest, text: string): void {
  sendKeys(text);
  sendKeys(KEY.enter);
}

test("every rebuild draws an unacknowledged anomaly notice at the bottom, below a pending frame", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  modeUnderTest.deliver(streamedFrame(5, "streamed five"));
  for (const nodeNumber of [91, 92]) {
    modeUnderTest.deliver(contextChanged(2, nodeNumber));
    assert.deepEqual(modeUnderTest.parts().resolved, [
      "● file one",
      "● file two",
    ]);
    assert.deepEqual(linesWithAnomalies(modeUnderTest), [
      "● file one",
      "● file two",
      "● streamed five",
      "anomaly 60",
    ]);
  }
});

test("submitting a prompt leaves the notice where it is, and the next rebuild does not draw it; a later anomaly is unacknowledged", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  submitPrompt(modeUnderTest, "hello");
  assert.deepEqual(modeUnderTest.sent.at(-1), {
    type: "prompt",
    content: "hello",
  });
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "anomaly 60",
    "● file two",
  ]);
  modeUnderTest.deliver(trackerAnomalyEvent(61), contextChanged(2, 91));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● file two",
    "anomaly 61",
  ]);
});

test("a local command acknowledges nothing", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  submitPrompt(modeUnderTest, "/model model-b");
  modeUnderTest.deliver(contextChanged(2, 91));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● file two",
    "anomaly 60",
  ]);
});

test("answering a permission request acknowledges", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  const ask = permissionRequestOf(
    "Bash",
    { command: "ls" },
    {
      signal: new AbortController().signal,
      toolUseID: "toolu_ls",
      requestId: "req_ls",
    },
    0,
  );
  modeUnderTest.deliver({
    kind: "permissionRequested",
    nodeId: entryIdN(50),
    request: ask,
  });
  modeUnderTest.sendKeys(KEY.enter);
  assert.equal(modeUnderTest.sent.at(-1)?.type, "permission-response");
  modeUnderTest.deliver(
    {
      kind: "permissionResolved",
      nodeId: entryIdN(51),
      toolUseId: ask.toolUseId,
      toolName: ask.toolName,
      resolution: { behavior: "allow" },
    },
    contextChanged(2, 91),
  );
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● file two",
  ]);
});

test("a /tree pick acknowledges", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  submitPrompt(modeUnderTest, "/tree");
  // The selector lays out its rows when it renders, so a key before the
  // first render picks nothing.
  modeUnderTest.screen();
  modeUnderTest.sendKeys(KEY.up);
  modeUnderTest.sendKeys(KEY.enter);
  assert.equal(modeUnderTest.sent.at(-1)?.type, "set-context");
  modeUnderTest.deliver(contextChanged(2, 91));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● file two",
  ]);
});

test("an anomaly reported inside a scan window is drawn by the rebuild that closes it", (t) => {
  const modeUnderTest = attachModeUnderTest(t, announcedA, []);
  const entry1 = fileEntry(1, "file one");
  modeUnderTest.deliver(...fileOpenA, entry1);
  modeUnderTest.deliver(
    rescan(SESSION_ID_A, 9),
    entry1,
    trackerAnomalyEvent(60),
  );
  assert.deepEqual(linesWithAnomalies(modeUnderTest), []);
  modeUnderTest.deliver(scanComplete);
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "anomaly 60",
  ]);
});

test("a startup warning heads the transcript at attach, is drawn at the bottom by a rebuild, and not after an acknowledgement", (t) => {
  const modeUnderTest = attachModeUnderTest(
    t,
    announcedA,
    [],
    ["settings: unknown key"],
  );
  modeUnderTest.deliver(...fileOpenA, init, fileEntry(1, "file one"));
  // `fileOpenA`'s scan closed with a rebuild.
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "settings: unknown key",
    "● file one",
  ]);
  modeUnderTest.deliver(contextChanged(1, 91));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "settings: unknown key",
  ]);
  submitPrompt(modeUnderTest, "hello");
  modeUnderTest.deliver(contextChanged(1, 92));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), ["● file one"]);
});

test("a redrawn notice joins the resolved part when the pending items above it do", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  modeUnderTest.deliver(
    streamedFrame(5, "streamed five"),
    contextChanged(2, 91),
  );
  assert.equal(modeUnderTest.parts().pending.length > 1, true);
  modeUnderTest.deliver(
    entryEvent(
      assistantEntry({
        uuid: entryIdN(5),
        text: "streamed five",
        parentUuid: entryIdN(2),
      }),
    ),
  );
  assert.deepEqual(modeUnderTest.parts().pending, []);
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● file two",
    "● streamed five",
    "anomaly 60",
  ]);
});

test("an anomaly report still pending at a rebuild is drawn once, and not at all once acknowledged", (t) => {
  const modeUnderTest = attachModeUnderTest(t, announcedA, []);
  modeUnderTest.deliver(
    ...fileOpenA,
    init,
    fileEntry(1, "file one"),
    streamedFrame(5, "streamed five"),
    trackerAnomalyEvent(60, "query"),
    contextChanged(1, 91),
  );
  const withNotice = ["● file one", "● streamed five", "anomaly 60"];
  assert.deepEqual(linesWithAnomalies(modeUnderTest), withNotice);
  submitPrompt(modeUnderTest, "hello");
  assert.deepEqual(linesWithAnomalies(modeUnderTest), withNotice);
  modeUnderTest.deliver(contextChanged(1, 92));
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "● streamed five",
  ]);
});

test("a prompt submitted inside a scan window does not acknowledge the anomaly the blank transcript hides", (t) => {
  const modeUnderTest = attachModeUnderTest(t, announcedA, []);
  const entry1 = fileEntry(1, "file one");
  modeUnderTest.deliver(...fileOpenA, entry1);
  modeUnderTest.deliver(
    rescan(SESSION_ID_A, 9),
    entry1,
    trackerAnomalyEvent(60),
  );
  submitPrompt(modeUnderTest, "hello");
  assert.equal(modeUnderTest.sent.at(-1)?.type, "prompt");
  modeUnderTest.deliver(scanComplete);
  assert.deepEqual(linesWithAnomalies(modeUnderTest), [
    "● file one",
    "anomaly 60",
  ]);
});

test("a conversation reset empties the transcript and draws the unacknowledged notices again, in arrival order", (t) => {
  const modeUnderTest = attachModeUnderTest(t, announcedA, [], ["warning W"]);
  modeUnderTest.deliver(
    ...fileOpenA,
    init,
    fileEntry(1, "file one"),
    trackerAnomalyEvent(60),
    trackerAnomalyEvent(61),
    sdkFrameEvent("conversation_reset", {}, entryIdN(70)),
  );
  // The reset took the welcome line, which `parts` reads from: read the
  // screen.
  assert.deepEqual(
    modeUnderTest
      .screen()
      .match(/file one|conversation reset|warning W|anomaly 6\d/g),
    ["conversation reset", "warning W", "anomaly 60", "anomaly 61"],
  );
});

test("a /tree pick refused because the assistant is busy acknowledges nothing", (t) => {
  const modeUnderTest = modeWithAnomaly(t);
  modeUnderTest.deliver(
    queueEvent(7, { text: "go" }),
    dequeueEvent("turn", [7]),
  );
  submitPrompt(modeUnderTest, "/tree");
  modeUnderTest.screen();
  modeUnderTest.sendKeys(KEY.up);
  modeUnderTest.sendKeys(KEY.enter);
  assert.ok(modeUnderTest.screen().includes("cannot navigate tree"));
  modeUnderTest.deliver(contextChanged(2, 91));
  assert.equal(linesWithAnomalies(modeUnderTest).at(-1), "anomaly 60");
});
