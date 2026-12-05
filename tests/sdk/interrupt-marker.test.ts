// The CLI's interrupted-request marker, as interruptMarkerText
// (src/core/session/entry-predicates.ts) recognises it: ending a pending
// permission ask by an interrupt, or by a deny with `interrupt: true`
// (CANCEL_DENY, src/tui/permission-dialog.ts), yields a
// `[Request interrupted…` user message both as a live SDK frame and as a
// session entry, neither carrying `origin`, and ends the turn. Interrupting
// a running call does the same after the call's plain-deny `tool_result`,
// a separate entry. Free: the answering shim stands in for the API and
// makes the model's first reply a Bash call.

import { asSessionId, type SessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { ToolResultBlockParam } from "@anthropic-ai/sdk/resources";
import type {
  PermissionResult,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { expectsSdkTwin } from "../../src/core/agent-state/index.ts";
import {
  interruptMarkerText,
  isToolResultEntry,
} from "../../src/core/session/entry-predicates.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { PLAIN_DENY_MESSAGE } from "../../src/core/protocol/index.ts";
import { CANCEL_DENY } from "../../src/tui/permission-dialog.ts";
import { startAnsweringShim, toolUseStream } from "./answering-shim.ts";
import {
  assertVersions,
  baseEnv,
  makeConfigDir,
  query,
  type SdkFrameQuery,
} from "./harness.ts";

const BASH_CALL_ID = "toolu_bash";

interface EndedTurn {
  userFrames: SDKUserMessage[];
  entries: SessionEntry[];
  apiRequests: number;
  resultSubtype: string | undefined;
}

/** How the turn's one Bash call meets its end. */
interface BashCall {
  command: string;
  /** Answers the call's permission ask (it may interrupt `turn` instead);
   *  absent, the command is pre-approved and runs. */
  endAsk?: (
    turn: SdkFrameQuery,
    signal: AbortSignal,
  ) => Promise<PermissionResult>;
  /** Runs once the call is on the query stream. */
  onCall?: (turn: SdkFrameQuery) => Promise<void>;
}

/** One turn whose first model reply is `call`. */
async function runBashTurn(
  caseName: string,
  call: BashCall,
): Promise<EndedTurn> {
  assertVersions();
  let apiRequests = 0;
  const shim = await startAnsweringShim((body) => {
    apiRequests += 1;
    if (apiRequests !== 1) return undefined;
    return toolUseStream(
      (body as { model?: string }).model ?? "unknown",
      BASH_CALL_ID,
      "Bash",
      { command: call.command, description: call.command },
    );
  });
  const configDir = makeConfigDir(
    `interrupt-marker-${caseName}`,
    undefined,
    "never-expiring",
  );
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  let endInput!: () => void;
  const inputEnded = new Promise<void>((resolve) => (endInput = resolve));
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield {
      type: "user",
      message: { role: "user", content: "run a command" },
      parent_tool_use_id: null,
    };
    await inputEnded;
  }
  const { endAsk } = call;
  const userFrames: SDKUserMessage[] = [];
  let sessionId: SessionId | undefined;
  let resultSubtype: string | undefined;
  try {
    const liveQuery = query({
      prompt: input(),
      options: {
        cwd,
        env: baseEnv(configDir, {
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
        }),
        ...(endAsk === undefined
          ? {
              permissionMode: "dontAsk",
              allowedTools: ["Bash"],
            }
          : {
              canUseTool: (_toolName, _toolInput, { signal }) =>
                endAsk(liveQuery, signal),
            }),
      },
    });
    for await (const frame of liveQuery) {
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "assistant") await call.onCall?.(liveQuery);
      if (frame.type === "user") userFrames.push(frame);
      if (frame.type === "result") {
        resultSubtype = frame.subtype;
        break;
      }
    }
    endInput();
    liveQuery.close();
  } finally {
    shim.close();
  }
  assert.ok(sessionId, "no system/init");
  const entries = readSessionEntries(
    sessionFilePath(configDir, cwd, sessionId),
  );
  rmSync(cwd, { recursive: true, force: true });
  return { userFrames, entries, apiRequests, resultSubtype };
}

/** Resolves once a process runs exactly `commandLine`. */
async function awaitProcess(commandLine: string): Promise<void> {
  for (let attempt = 0, waitMs = 50; attempt < 10; attempt++, waitMs *= 2) {
    if (spawnSync("pgrep", ["-xf", commandLine]).status === 0) return;
    await delay(waitMs);
  }
  throw new Error(`${commandLine} never started`);
}

function assertMarkerAndTurnEnd(ended: EndedTurn): void {
  const markerFrames = ended.userFrames.filter(
    (frame) => interruptMarkerText(frame) !== undefined,
  );
  assert.equal(markerFrames.length, 1, "one marker frame");
  const markerEntries = ended.entries.filter(
    (entry) =>
      entry.type === "user" && interruptMarkerText(entry) !== undefined,
  );
  assert.deepEqual(
    markerEntries.map(({ uuid: entryId }) => entryId),
    [markerFrames[0]!.uuid],
    "the marker's entry shares its frame's uuid",
  );
  assert.equal(ended.apiRequests, 1, "the model is not asked again");
  assert.equal(ended.resultSubtype, "error_during_execution");
}

test("an interrupt during a permission ask: the marker arrives as a frame and an entry, without origin", async () => {
  const ended = await runBashTurn("interrupt", {
    command: "touch needs-permission",
    endAsk: (turn, signal) =>
      new Promise<PermissionResult>((_resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new Error("interrupted")),
        );
        void turn.interrupt();
      }),
  });
  assertMarkerAndTurnEnd(ended);
});

test("CANCEL_DENY ends the turn like native's Cancel: the plain-deny tool_result, then the marker", async () => {
  const ended = await runBashTurn("cancel-deny", {
    command: "touch needs-permission",
    endAsk: () => Promise.resolve(CANCEL_DENY),
  });
  assertMarkerAndTurnEnd(ended);
  const toolResults = ended.userFrames.flatMap((frame) =>
    Array.isArray(frame.message.content)
      ? frame.message.content.filter((block) => block.type === "tool_result")
      : [],
  );
  assert.deepEqual(
    toolResults.map((block) => block.content),
    [PLAIN_DENY_MESSAGE],
  );
});

test("an interrupt during a running tool call: the plain-deny tool_result on both streams, then the marker as its own entry", async () => {
  // Runs until interrupted. Not `sleep`: the CLI blocks a standalone sleep.
  const command = "tail -f /dev/null";
  const ended = await runBashTurn("running", {
    command,
    onCall: async (turn) => {
      await awaitProcess(command);
      await turn.interrupt();
    },
  });
  assertMarkerAndTurnEnd(ended);
  const resultEntries = ended.entries.filter(isToolResultEntry);
  assert.deepEqual(
    resultEntries.map((entry) => ({
      content: (
        entry.message as { content: ToolResultBlockParam[] }
      ).content.map(({ tool_use_id, content }) => ({
        tool_use_id,
        // The CLI appends a note that the call was stopped while running.
        startsWithPlainDeny:
          typeof content === "string" && content.startsWith(PLAIN_DENY_MESSAGE),
      })),
      toolUseResult: entry.toolUseResult,
      toolDenialKind: entry.toolDenialKind,
      twinExpectation: expectsSdkTwin(entry),
    })),
    [
      {
        content: [{ tool_use_id: BASH_CALL_ID, startsWithPlainDeny: true }],
        toolUseResult: "User rejected tool use",
        toolDenialKind: "user-rejected",
        twinExpectation: "expected",
      },
    ],
  );
  assert.ok(
    ended.userFrames.some((frame) => frame.uuid === resultEntries[0]!.uuid),
    "the rejected result reaches the query stream",
  );
  const markerIndex = ended.entries.findIndex(
    (entry) =>
      entry.type === "user" && interruptMarkerText(entry) !== undefined,
  );
  assert.ok(
    ended.entries.indexOf(resultEntries[0]!) < markerIndex,
    "the marker follows the result",
  );
  assert.ok(
    !isToolResultEntry(ended.entries[markerIndex]!),
    "the marker is its own entry",
  );
});
