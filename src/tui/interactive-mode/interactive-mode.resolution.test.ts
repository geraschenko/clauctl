/**
 * InteractiveMode's event wiring — arrival rendering, the resolution
 * buffer, the session trees and the transcript — over the real fold: each
 * test feeds events through `nextAgentState` and reads the screen. The
 * mode is mounted with the resolved boundary drawn, so the transcript
 * reads as its two parts (`transcriptParts`). Event fixtures:
 * src/core/agent-state/agent-event-fixtures.ts, whose ids are `entryIdN(n)`;
 * entries: src/core/session/entry-fixtures.ts; the frames here add what
 * rendering needs (text, an API message id, a model).
 */

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { nextAgentState } from "../../core/agent-state/index.ts";
import { permissionRequestOf } from "../../core/protocol-server/index.ts";
import type {
  AgentEvent,
  AgentState,
  CommandLifecycleFrame,
} from "../../core/protocol/index.ts";
import {
  announcedA,
  contextChanged,
  dequeued,
  entryEvent,
  fileChanged,
  fileOpenA,
  init,
  promptEntryEvent,
  queryChanged,
  queued,
  rescan,
  scanComplete,
  sdkFrameEvent,
  SESSION_A,
  SESSION_B,
} from "../../core/agent-state/agent-event-fixtures.ts";
import { assistantEntry } from "../../core/session/entry-fixtures.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import { entryIdN } from "../../core/id-fixtures.ts";
import { mount, type MountedMode } from "./tests/mount.ts";

const USAGE = { input_tokens: 5, output_tokens: 7 };

/** Assistant message `n`'s query frame saying `text`, its API message id
 *  the one `assistantEntry(entryIdN(n), …)` files it under. */
const assistantFrame = (
  n: number,
  text: string,
  model = "model-a",
): AgentEvent =>
  sdkFrameEvent("assistant", {
    uuid: entryIdN(n),
    message: {
      id: `msg-${entryIdN(n)}`,
      role: "assistant",
      model,
      content: [{ type: "text", text }],
      stop_reason: null,
      usage: USAGE,
    },
  });

/** An entry event no query frame will echo: it resolves as soon as every
 *  entry before it has. */
const fileOnlyEntryEvent = (entry: SessionEntry): AgentEvent =>
  entryEvent(entry, "none");

/** A failed turn's `result` frame, uuid `entryIdN(n)`. */
const failedResult = (n: number): AgentEvent =>
  sdkFrameEvent("result", {
    uuid: entryIdN(n),
    subtype: "error_during_execution",
    is_error: true,
  });

const TURN_FAILED = "turn failed: error_during_execution";

/** The transcript's lines in its two parts, read off the screen: the
 *  resolved part runs from the welcome line to the boundary rule, the
 *  pending part from there to the status area (the activity spinner) or
 *  the editor's top rule. Lines are trimmed, blank ones dropped, and the
 *  terminal's OSC 133 prompt marks removed. */
function transcriptParts(screen: string): {
  resolved: string[];
  pending: string[];
} {
  const lines = screen
    .split("\n")
    // eslint-disable-next-line no-control-regex
    .map((line) => line.replaceAll(/\u001b?\]133;[A-Z]\u0007?/g, "").trim())
    .filter((line) => line !== "");
  const isRule = (line: string): boolean => /^─+$/.test(line);
  const welcome = lines.findIndex((line) => line.startsWith("Welcome to"));
  assert.notEqual(welcome, -1, "no welcome line");
  const boundary = lines.findIndex(isRule);
  assert.ok(boundary > welcome, "no resolved boundary");
  const afterBoundary = lines.slice(boundary + 1);
  const pendingEnd = afterBoundary.findIndex(
    (line) => isRule(line) || /^[⠀-⣿] /.test(line),
  );
  assert.notEqual(pendingEnd, -1, "no end of the pending part");
  return {
    resolved: lines.slice(welcome + 1, boundary),
    pending: afterBoundary.slice(0, pendingEnd),
  };
}

interface ModeUnderTest extends MountedMode {
  /** Folds each event and delivers it with its state, as the protocol
   *  client does. */
  deliver: (...events: AgentEvent[]) => void;
  parts: () => ReturnType<typeof transcriptParts>;
}

/** A mode attached at `seed` with the history entries the seed has
 *  observed. */
function attachModeUnderTest(
  t: TestContext,
  seed: AgentState,
  historyEntries: readonly SessionEntry[],
): ModeUnderTest {
  const mountedMode = mount(seed, historyEntries, {
    showResolvedBoundary: true,
  });
  // A working agent's spinner would keep the process alive.
  t.after(() => mountedMode.mode.dispose());
  let state = seed;
  return {
    ...mountedMode,
    deliver: (...events) => {
      for (const event of events) {
        state = nextAgentState(state, event);
        mountedMode.mode.handleEvent(event, state);
      }
    },
    parts: () => transcriptParts(mountedMode.screen()),
  };
}

test("a query frame is drawn pending when it arrives and moves to the resolved part, re-rendered from its entry, when the entry resolves it", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(...fileOpenA, init, assistantFrame(2, "streamed two"));
  assert.deepEqual(parts(), { resolved: [], pending: ["● streamed two"] });
  deliver(entryEvent(assistantEntry(entryIdN(2), "filed two")));
  assert.deepEqual(parts(), { resolved: ["● filed two"], pending: [] });
});

test("an entry ahead of its frame draws nothing until the frame resolves it, then once", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(
    ...fileOpenA,
    init,
    entryEvent(assistantEntry(entryIdN(2), "filed two")),
  );
  assert.deepEqual(parts(), { resolved: [], pending: [] });
  deliver(assistantFrame(2, "streamed two"));
  assert.deepEqual(parts(), { resolved: ["● filed two"], pending: [] });
});

test("a prompt seen queued is drawn at its dequeue and replaced in place by its entry", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(...fileOpenA, init, queued(1, "one"));
  assert.deepEqual(parts(), { resolved: [], pending: [] });
  deliver(dequeued("turn", [1]));
  assert.deepEqual(parts(), { resolved: [], pending: ["❯ one"] });
  // The entry's text is "hello" (`promptEntryEvent`).
  deliver(promptEntryEvent(1));
  assert.deepEqual(parts(), { resolved: ["❯ hello"], pending: [] });
});

test("a prompt whose entry arrived first is drawn once, resolved, in its dequeue's own step", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(...fileOpenA, init, queued(1, "one"), promptEntryEvent(1));
  assert.deepEqual(parts(), { resolved: [], pending: [] });
  deliver(dequeued("turn", [1]));
  assert.deepEqual(parts(), { resolved: ["❯ hello"], pending: [] });
});

/** Both parts in order, for steps where the boundary's place is not
 *  under test. */
const transcriptLines = ({
  resolved,
  pending,
}: ReturnType<typeof transcriptParts>): string[] => [...resolved, ...pending];

test("a failed result resolving in its own step draws its notice once, in the resolved part: a later file-only entry lands below it", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(...fileOpenA, init, failedResult(3));
  assert.deepEqual(transcriptLines(parts()), [TURN_FAILED]);
  // A file-only entry joins the resolved part's end, so the notice above
  // it is resolved.
  deliver(fileOnlyEntryEvent(assistantEntry(entryIdN(4), "file four")));
  assert.deepEqual(parts(), {
    resolved: [TURN_FAILED, "● file four"],
    pending: [],
  });
});

test("a failed result behind a pending frame stays pending below it", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(
    ...fileOpenA,
    init,
    assistantFrame(2, "streamed two"),
    failedResult(3),
  );
  assert.deepEqual(parts(), {
    resolved: [],
    pending: ["● streamed two", TURN_FAILED],
  });
  deliver(entryEvent(assistantEntry(entryIdN(2), "filed two")));
  assert.deepEqual(transcriptLines(parts()), ["● filed two", TURN_FAILED]);
});

test("a notice whose node resolves without an entry is drawn above the resolved boundary at once", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(...fileOpenA, init, failedResult(3));
  assert.deepEqual(parts(), { resolved: [TURN_FAILED], pending: [] });
});

/** A blocked prompt's `system/informational` frame and entry, which
 *  share uuid `entryIdN(n)` (tests/sdk/notice-sources.test.ts). */
const blockedPromptFrame = (n: number): AgentEvent =>
  sdkFrameEvent("system", {
    uuid: entryIdN(n),
    subtype: "informational",
    level: "warning",
    content: "prompt blocked",
  });
const blockedPromptEntry = (n: number): SessionEntry => ({
  type: "system",
  subtype: "informational",
  level: "warning",
  content: "prompt blocked",
  uuid: entryIdN(n),
  parentUuid: null,
});

test("a notice both its frame and its entry carry is drawn once, in place, whichever arrives first", (t) => {
  const frameFirst = attachModeUnderTest(t, announcedA, []);
  frameFirst.deliver(
    ...fileOpenA,
    init,
    blockedPromptFrame(2),
    failedResult(3),
    fileOnlyEntryEvent(blockedPromptEntry(2)),
  );
  assert.deepEqual(frameFirst.parts(), {
    resolved: ["prompt blocked", TURN_FAILED],
    pending: [],
  });
  const entryFirst = attachModeUnderTest(t, announcedA, []);
  entryFirst.deliver(
    ...fileOpenA,
    init,
    fileOnlyEntryEvent(blockedPromptEntry(2)),
    blockedPromptFrame(2),
  );
  assert.deepEqual(entryFirst.parts(), {
    resolved: ["prompt blocked"],
    pending: [],
  });
});

test("a rebuild recovers the notices entries record and loses those only frames carried", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  const blockedPrompt = blockedPromptEntry(2);
  const reply = assistantEntry(entryIdN(4), "file four", entryIdN(2));
  deliver(
    ...fileOpenA,
    init,
    blockedPromptFrame(2),
    fileOnlyEntryEvent(blockedPrompt),
    failedResult(3),
    fileOnlyEntryEvent(reply),
  );
  assert.deepEqual(transcriptLines(parts()), [
    "prompt blocked",
    TURN_FAILED,
    "● file four",
  ]);
  deliver(contextChanged(4, 91));
  assert.deepEqual(parts(), {
    resolved: ["prompt blocked", "● file four"],
    pending: [],
  });
});

test("a permission ask and its resolution draw one notice each, in order", (t) => {
  const { deliver, parts, screen } = attachModeUnderTest(t, announcedA, []);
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
  const REQUESTED = "permission requested: Bash command: ls";
  deliver(...fileOpenA, init, {
    kind: "permissionRequested",
    nodeId: entryIdN(50),
    request: ask,
  });
  // The dialog holds the input slot, so there is no editor rule to end
  // the pending part at: count on the whole screen.
  assert.equal(screen().split(REQUESTED).length - 1, 1);
  deliver({
    kind: "permissionResolved",
    nodeId: entryIdN(51),
    toolUseId: ask.toolUseId,
    toolName: ask.toolName,
    resolution: { behavior: "allow" },
  });
  assert.deepEqual(transcriptLines(parts()), [REQUESTED, "permission allowed"]);
});

test("a same-file rescan with a frame pending: blank during the scan, then each entry once and the pending frame once", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  const entry1 = fileOnlyEntryEvent(assistantEntry(entryIdN(1), "file one"));
  const entry2 = fileOnlyEntryEvent(
    assistantEntry(entryIdN(2), "file two", entryIdN(1)),
  );
  deliver(...fileOpenA, entry1, entry2, assistantFrame(3, "streamed three"));
  const beforeRescan = {
    resolved: ["● file one", "● file two"],
    pending: ["● streamed three"],
  };
  assert.deepEqual(parts(), beforeRescan);
  deliver(rescan(SESSION_A, 9), entry1, entry2);
  assert.deepEqual(parts(), { resolved: [], pending: [] });
  deliver(scanComplete);
  assert.deepEqual(parts(), beforeRescan);
});

test("a resolved contextChanged rebuilds: the new display path's entries once, the pending frame redrawn once", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(
    ...fileOpenA,
    fileOnlyEntryEvent(assistantEntry(entryIdN(1), "file one")),
    fileOnlyEntryEvent(assistantEntry(entryIdN(2), "file two", entryIdN(1))),
    fileOnlyEntryEvent(assistantEntry(entryIdN(3), "file three", entryIdN(2))),
    assistantFrame(5, "streamed five"),
    // A branch off entry 1: the new leaf.
    fileOnlyEntryEvent(assistantEntry(entryIdN(4), "branch four", entryIdN(1))),
  );
  // Until the context change resolves, the branch entry is appended.
  assert.deepEqual(parts(), {
    resolved: ["● file one", "● file two", "● file three", "● branch four"],
    pending: ["● streamed five"],
  });
  deliver(contextChanged(4, 91));
  assert.deepEqual(parts(), {
    resolved: ["● file one", "● branch four"],
    pending: ["● streamed five"],
  });
});

/** The state after `events`, folded from `seed`: an attach seed. */
const seedAfter = (seed: AgentState, ...events: AgentEvent[]): AgentState =>
  events.reduce(nextAgentState, seed);

test("a contextChanged pending at the seed, never delivered: the history path at attach, the post-boundary path once its node resolves", (t) => {
  const historyEntries = [
    assistantEntry(entryIdN(1), "file one"),
    assistantEntry(entryIdN(2), "file two", entryIdN(1)),
    assistantEntry(entryIdN(3), "file three", entryIdN(2)),
    // A branch off entry 1, awaiting its query echo at the seed.
    assistantEntry(entryIdN(4), "branch four", entryIdN(1)),
  ];
  const seed = seedAfter(
    announcedA,
    ...fileOpenA,
    ...historyEntries.slice(0, 3).map(fileOnlyEntryEvent),
    entryEvent(historyEntries[3]!),
    // Pends behind entry 4, so this subscriber never receives it.
    contextChanged(4, 91),
  );
  const { deliver, parts } = attachModeUnderTest(t, seed, historyEntries);
  assert.deepEqual(parts(), {
    resolved: ["● file one", "● file two", "● file three"],
    pending: [],
  });
  deliver(assistantFrame(4, "streamed four"));
  assert.deepEqual(parts(), {
    resolved: ["● file one", "● branch four"],
    pending: [],
  });
});

test("attach while the query session awaits its file: the file session's history is not drawn, the switch's events fill the transcript", (t) => {
  const historyEntries = [assistantEntry(entryIdN(1), "a one")];
  const seed = seedAfter(
    announcedA,
    ...fileOpenA,
    ...historyEntries.map(fileOnlyEntryEvent),
    queryChanged(SESSION_B),
  );
  const { deliver, parts } = attachModeUnderTest(t, seed, historyEntries);
  assert.deepEqual(parts(), { resolved: [], pending: [] });
  deliver(
    fileChanged(SESSION_B),
    fileOnlyEntryEvent(assistantEntry(entryIdN(2), "b two")),
    scanComplete,
  );
  assert.deepEqual(parts(), { resolved: ["● b two"], pending: [] });
});

const MODEL_CHANGED = "[model: model-a -> model-b]";

test("a model change between file-only entries shows its notice once, before the second entry, above a pending frame", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(
    ...fileOpenA,
    fileOnlyEntryEvent(
      assistantEntry(entryIdN(1), "file one", null, { model: "model-a" }),
    ),
    assistantFrame(3, "streamed three", "model-b"),
    fileOnlyEntryEvent(
      assistantEntry(entryIdN(2), "file two", entryIdN(1), {
        model: "model-b",
      }),
    ),
  );
  assert.deepEqual(parts(), {
    resolved: ["● file one", MODEL_CHANGED, "● file two"],
    pending: ["● streamed three"],
  });
});

test("a model change on an entry whose frame was drawn shows its notice once, before that entry, a later frame still pending", (t) => {
  const { deliver, parts } = attachModeUnderTest(t, announcedA, []);
  deliver(
    ...fileOpenA,
    fileOnlyEntryEvent(
      assistantEntry(entryIdN(1), "file one", null, { model: "model-a" }),
    ),
    assistantFrame(2, "streamed two", "model-b"),
    assistantFrame(3, "streamed three", "model-b"),
  );
  assert.deepEqual(parts(), {
    resolved: ["● file one"],
    pending: ["● streamed two", "● streamed three"],
  });
  deliver(
    entryEvent(
      assistantEntry(entryIdN(2), "filed two", entryIdN(1), {
        model: "model-b",
      }),
    ),
  );
  assert.deepEqual(parts(), {
    resolved: ["● file one", MODEL_CHANGED, "● filed two"],
    pending: ["● streamed three"],
  });
  deliver(
    entryEvent(
      assistantEntry(entryIdN(3), "filed three", entryIdN(2), {
        model: "model-b",
      }),
    ),
  );
  assert.deepEqual(parts(), {
    resolved: ["● file one", MODEL_CHANGED, "● filed two", "● filed three"],
    pending: [],
  });
});

/** A `command_lifecycle` frame as the CLI sends it for a uuid-stamped
 *  prompt (docs/derisk/uuid-stamping/captures/events.jsonl), about prompt
 *  `n`, its own uuid `entryIdN(frameN)`. */
const commandLifecycleFrame = (
  n: number,
  state: CommandLifecycleFrame["state"],
  frameN: number,
): AgentEvent => ({
  kind: "sdkFrame",
  frame: {
    type: "command_lifecycle",
    command_uuid: entryIdN(n),
    state,
    uuid: entryIdN(frameN),
    session_id: SESSION_A,
  },
});

test("the command_lifecycle frames of a prompt sent mid-turn draw nothing, live and at a later attach", (t) => {
  const midTurnPrompt: AgentEvent[] = [
    ...fileOpenA,
    init,
    queued(3, "three"),
    commandLifecycleFrame(3, "queued", 4),
    commandLifecycleFrame(3, "started", 5),
  ];
  const live = attachModeUnderTest(t, announcedA, []);
  live.deliver(...midTurnPrompt);
  assert.deepEqual(live.parts(), { resolved: [], pending: [] });

  const stateAfter = midTurnPrompt.reduce(nextAgentState, announcedA);
  const later = attachModeUnderTest(t, stateAfter, []);
  later.deliver(commandLifecycleFrame(3, "completed", 6));
  assert.deepEqual(later.parts(), { resolved: [], pending: [] });
});
