// Where the transcript places notices: an event's (drawn at arrival,
// moved at resolution) and an entry's model or permission-mode change.

import { subscriptionResolvedNode } from "../../core/resolution-buffer/resolved-node-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  Container,
  KeybindingsManager,
  setKeybindings,
} from "@earendil-works/pi-tui";
import type { AgentState } from "../../core/protocol/index.ts";
import type { SubscriptionResolvedNode } from "../../core/resolution-buffer/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import { DEFAULT_POLICY } from "../../view/presentation-policy/index.ts";
import { entryIdN, sessionIdN } from "../../core/id-fixtures.ts";
import { CLAUCTL_KEYBINDINGS } from "../keybindings.ts";
import { Transcript } from "./transcript.ts";
import { assistantEntry } from "../../core/session/entry-fixtures.ts";

setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));
initTheme("dark");

const NO_USAGE = { input_tokens: 0, output_tokens: 0 };

/** Fixtures carry only the fields the conversions read. */
function assistantFrame(n: number, model: string, text: string): SDKMessage {
  return {
    type: "assistant",
    uuid: entryIdN(n),
    parent_tool_use_id: null,
    session_id: sessionIdN(1),
    message: {
      id: `msg_${n}`,
      model,
      role: "assistant",
      content: [{ type: "text", text }],
      stop_reason: null,
      usage: NO_USAGE,
    },
  } as unknown as SDKMessage;
}

function promptEntry(n: number, permissionMode: string): SessionEntry {
  return {
    type: "user",
    uuid: entryIdN(n),
    parentUuid: null,
    permissionMode,
    message: { role: "user", content: `prompt ${n}` },
  };
}

function failedResult(n: number): SDKMessage {
  return {
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    uuid: entryIdN(n),
    session_id: sessionIdN(1),
  } as unknown as SDKMessage;
}

/** An entry that never pended (the history, a rebuild). */
function appendEntry(transcript: Transcript, entry: SessionEntry): void {
  transcript.appendResolvedEntry(entry);
}

/** The node the merge resolved for uuid `n`; the transcript reads its id
 *  and entry only. */
function resolvedNode(
  n: number,
  entry?: SessionEntry,
): SubscriptionResolvedNode {
  return subscriptionResolvedNode(
    entryIdN(n),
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

// eslint-disable-next-line no-control-regex
const TERMINAL_SEQUENCES = /\u001b\][^\u0007]*\u0007|\u001b\[[0-9;?]*[A-Za-z]/g;

/** The transcript with its resolved boundary shown, and the non-blank
 *  rendered lines, the boundary as "---". */
function makeTranscript(): { transcript: Transcript; lines: () => string[] } {
  const container = new Container();
  const transcript = new Transcript(container, DEFAULT_POLICY, true);
  return {
    transcript,
    lines: () =>
      container
        .render(80)
        .map((line) => line.replaceAll(TERMINAL_SEQUENCES, "").trim())
        .filter((line) => line !== "")
        .map((line) => (/^─+$/.test(line) ? "---" : line)),
  };
}

test("a model change's notice goes before its entry's item in the resolved part, whatever still pends", () => {
  const { transcript, lines } = makeTranscript();
  appendEntry(
    transcript,
    assistantEntry({ uuid: entryIdN(1), text: "FIRST", model: "haiku" }),
  );
  transcript.append(assistantFrame(2, "sonnet", "SECOND"));
  transcript.append(assistantFrame(3, "sonnet", "THIRD"));
  transcript.resolve(
    resolvedNode(
      2,
      assistantEntry({ uuid: entryIdN(2), text: "SECOND", model: "sonnet" }),
    ),
  );
  assert.deepEqual(lines(), [
    "● FIRST",
    "[model: haiku -> sonnet]",
    "● SECOND",
    "---",
    "● THIRD",
  ]);
});

test("a permission-mode change's notice goes before its file-only prompt, above a pending answer", () => {
  const { transcript, lines } = makeTranscript();
  appendEntry(transcript, promptEntry(1, "default"));
  transcript.append(assistantFrame(2, "sonnet", "ANSWER"));
  transcript.resolve(resolvedNode(3, promptEntry(3, "acceptEdits")));
  assert.deepEqual(lines(), [
    "❯ prompt 1",
    "[permission-mode: default -> acceptEdits]",
    "❯ prompt 3",
    "---",
    "● ANSWER",
  ]);
});

test("a frame's notice is drawn pending and joins the resolved part when its node resolves", () => {
  const { transcript, lines } = makeTranscript();
  transcript.append(assistantFrame(1, "sonnet", "ANSWER"));
  transcript.append(failedResult(2));
  assert.deepEqual(lines(), [
    "---",
    "● ANSWER",
    "turn failed: error_during_execution",
  ]);
  transcript.resolve(
    resolvedNode(
      1,
      assistantEntry({ uuid: entryIdN(1), text: "ANSWER", model: "sonnet" }),
    ),
  );
  transcript.resolve(resolvedNode(2));
  // A later file-only entry lands below the resolved notice.
  transcript.resolve(resolvedNode(3, promptEntry(3, "default")));
  assert.deepEqual(lines(), [
    "● ANSWER",
    "turn failed: error_during_execution",
    "❯ prompt 3",
    "---",
  ]);
});

test("a frame's item joins the resolved part when its node resolves with an entry the transcript does not show", () => {
  const { transcript, lines } = makeTranscript();
  transcript.append(assistantFrame(1, "sonnet", "ANSWER"));
  assert.deepEqual(lines(), ["---", "● ANSWER"]);
  transcript.resolve(
    resolvedNode(1, {
      ...assistantEntry({ uuid: entryIdN(1), text: "ANSWER" }),
      isMeta: true,
    }),
  );
  assert.deepEqual(lines(), ["● ANSWER", "---"]);
});

test("a replayed frame draws its notice once", () => {
  const { transcript, lines } = makeTranscript();
  transcript.append(failedResult(1));
  transcript.append(failedResult(1));
  assert.deepEqual(lines(), ["---", "turn failed: error_during_execution"]);
});

test("a long notice shows in full, wrapped, as a block of its own", () => {
  const container = new Container();
  const transcript = new Transcript(container, DEFAULT_POLICY, false);
  const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
  transcript.append(assistantFrame(1, "sonnet", "ANSWER"));
  transcript.append({
    type: "system",
    subtype: "notification",
    text: words,
    uuid: entryIdN(2),
    session_id: sessionIdN(1),
  } as unknown as SDKMessage);
  const lines = container
    .render(60)
    .map((line) => line.replaceAll(TERMINAL_SEQUENCES, "").trimEnd());
  const firstWordLine = lines.findIndex((line) => line.includes("word0"));
  const lastWordLine = lines.findIndex((line) => line.includes("word29"));
  assert.ok(
    firstWordLine > 0 && lastWordLine > firstWordLine,
    lines.join("\n"),
  );
  assert.equal(lines[firstWordLine - 1], "");
  assert.equal(
    lines
      .slice(firstWordLine, lastWordLine + 1)
      .map((line) => line.trim())
      .join(" "),
    words,
  );
});
