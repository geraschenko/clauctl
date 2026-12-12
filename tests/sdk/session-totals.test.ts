// SDK expectation: how the CLI reports and saves a session's running
// totals, for the fold's `sessionTotals` and `modelFacts`
// (src/core/agent-state/frame-evidence.ts, fold-session-entry.ts,
// cost-state.ts there; docs/specs/session-totals.md). Facts
// pinned: a result frame's `total_cost_usd` and `modelUsage` are running
// totals of the session, continued by a resumed, rewound or forked query
// from the file's last `cost-state` entry; the CLI writes that entry when
// a query ends and on `/clear`, not between turns; `/clear` starts the new
// session at 0 and its own result says so; a sub-agent's requests are in
// the total; the per-model fields of both sources; a result keys its
// models as the init frame names the model. Evidence:
// docs/derisk/session-totals/. FREE: answering shim.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { followLines } from "line-follower";
import { newEntryId } from "../../src/core/ids.ts";
import { MODEL_FACTS_FIELDS } from "../../src/core/protocol/index.ts";
import {
  costStateSessionTotals,
  MODEL_TOTALS_FIELDS,
} from "../../src/core/session/cost-state.ts";
import { readSessionEntries } from "../../src/core/session/file.ts";
import { startAnsweringShim, toolUseStream } from "./answering-shim.ts";
import { assertVersions, query } from "./harness.ts";
import { scratchResumableSession } from "./resumable-session.ts";
import {
  HAIKU,
  toolCall,
  toolResult,
  writeFixture,
} from "./session-fixture.ts";
import { inputChannel } from "./stamped-input.ts";

interface TurnResult {
  sessionId: string;
  totalCostUsd: number;
  modelUsage: Record<string, Record<string, unknown>>;
  /** Each session file's saved totals when the result arrived, by
   *  session id. */
  savedTotals: Record<string, number[]>;
}

interface QueryRun {
  initModel: string;
  results: TurnResult[];
  /** As `TurnResult.savedTotals`, after the query closed. */
  savedTotals: Record<string, number[]>;
}

interface Capture {
  /** O: two turns, `/clear`, one turn in the new session. */
  turnsAndClear: QueryRun;
  fork: QueryRun;
  rewind: QueryRun;
  subAgent: QueryRun;
  originalId: string;
  sessionDir: string;
}

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    uuid: newEntryId(),
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

async function runSessions(): Promise<Capture> {
  assertVersions();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clauctl-sdktest-"));
  // Set before a turn whose first main-loop request should call the Agent
  // tool; every other request gets the shim's one-word reply.
  let agentCallPending = false;
  const shim = await startAnsweringShim((body) => {
    const request = body as { model?: string; stream?: boolean };
    if (request.stream !== true || !agentCallPending) return undefined;
    agentCallPending = false;
    return toolUseStream(request.model ?? "unknown", "toolu_agent", "Agent", {
      description: "say ready",
      prompt: "Reply with the word ready.",
      subagent_type: "general-purpose",
    });
  });
  const resumableSession = scratchResumableSession(
    writeFixture(
      cwd,
      [
        toolCall("toolu_totals", "Bash", "msg_totals"),
        toolResult("toolu_totals", 2),
        {
          type: "system",
          subtype: "turn_duration",
          durationMs: 5,
          isMeta: false,
        },
      ],
      HAIKU,
    ),
    undefined,
  );
  const sessionDir = path.dirname(resumableSession.sessionFile);
  const savedTotals = (): Record<string, number[]> =>
    Object.fromEntries(
      fs
        .readdirSync(sessionDir)
        .filter((name) => name.endsWith(".jsonl"))
        .map((name) => [
          path.basename(name, ".jsonl"),
          readSessionEntries(path.join(sessionDir, name)).flatMap((entry) =>
            entry.type === "cost-state" ? [entry.totalCostUSD as number] : [],
          ),
        ]),
    );

  /** Resolves once `sessionFile` holds more than `knownCount`
   *  `cost-state` entries. */
  const costStateSaved = (
    sessionFile: string,
    knownCount: number,
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      let costStateCount = 0;
      const follower = followLines(sessionFile, (event) => {
        if (event.kind === "failed") reject(event.error);
        if (
          event.kind === "line" &&
          event.line.text.startsWith('{"type":"cost-state"') &&
          ++costStateCount > knownCount
        ) {
          follower.close();
          resolve();
        }
      });
    });

  /** `prompts` as consecutive turns of one query, each pushed when the
   *  previous turn's result arrives. */
  async function runQuery(
    prompts: readonly string[],
    options: { forkSession?: boolean; resumeSessionAt?: string } = {},
  ): Promise<QueryRun> {
    const channel = inputChannel();
    const liveQuery = query({
      prompt: channel.input,
      options: {
        cwd,
        env: {
          ...resumableSession.env,
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
        },
        permissionMode: "dontAsk",
        resume: resumableSession.sessionId,
        ...options,
      },
    });
    const remaining = [...prompts];
    const results: TurnResult[] = [];
    let initModel = "";
    channel.push(userMessage(remaining.shift()!));
    try {
      for await (const frame of liveQuery) {
        if (frame.type === "system" && frame.subtype === "init") {
          initModel = frame.model;
        }
        if (frame.type !== "result") continue;
        results.push({
          sessionId: frame.session_id,
          totalCostUsd: frame.total_cost_usd,
          modelUsage: frame.modelUsage as unknown as TurnResult["modelUsage"],
          savedTotals: savedTotals(),
        });
        const next = remaining.shift();
        if (next === undefined) channel.end();
        else channel.push(userMessage(next));
      }
    } finally {
      liveQuery.close();
    }
    // The CLI saves its `cost-state` as it exits, after the stream ends.
    const lastResult = results.at(-1)!;
    await costStateSaved(
      path.join(sessionDir, `${lastResult.sessionId}.jsonl`),
      lastResult.savedTotals[lastResult.sessionId]?.length ?? 0,
    );
    return { initModel, results, savedTotals: savedTotals() };
  }

  const turnsAndClear = await runQuery([
    "Reply pong (1).",
    "Reply pong (2).",
    "/clear",
    "Reply pong (3).",
  ]);
  const fork = await runQuery(["Reply pong (4)."], { forkSession: true });
  const firstReply = readSessionEntries(resumableSession.sessionFile).filter(
    (entry) => entry.type === "assistant",
  )[1]!;
  const rewind = await runQuery(["Reply pong (5)."], {
    resumeSessionAt: firstReply.uuid!,
  });
  agentCallPending = true;
  const subAgent = await runQuery(["Launch a sub-agent."]);
  shim.close();
  return {
    turnsAndClear,
    fork,
    rewind,
    subAgent,
    originalId: resumableSession.sessionId,
    sessionDir,
  };
}

const capture = runSessions();

/** Totals are sums of one request's price; compare them to a tenth of it. */
function assertRequests(
  totalCostUsd: number,
  requestCount: number,
  capture: Capture,
): void {
  const requestPrice = capture.turnsAndClear.results[0]!.totalCostUsd;
  assert.ok(requestPrice > 0);
  assert.equal(
    Math.round((totalCostUsd / requestPrice) * 10),
    requestCount * 10,
  );
}

test("results carry the running total; nothing is saved between turns", async () => {
  const sessionCapture = await capture;
  const [first, second] = sessionCapture.turnsAndClear.results;
  assert.equal(first!.sessionId, sessionCapture.originalId);
  assertRequests(second!.totalCostUsd, 2, sessionCapture);
  assert.deepEqual(first!.savedTotals[sessionCapture.originalId], []);
  assert.deepEqual(second!.savedTotals[sessionCapture.originalId], []);
});

test("/clear saves the old session's total; its own result names the new session at 0", async () => {
  const sessionCapture = await capture;
  const [, second, clear, afterClear] = sessionCapture.turnsAndClear.results;
  assert.notEqual(clear!.sessionId, sessionCapture.originalId);
  assert.equal(clear!.totalCostUsd, 0);
  assert.deepEqual(clear!.modelUsage, {});
  assert.deepEqual(clear!.savedTotals[sessionCapture.originalId], [
    second!.totalCostUsd,
  ]);
  assert.equal(afterClear!.sessionId, clear!.sessionId);
  assertRequests(afterClear!.totalCostUsd, 1, sessionCapture);
});

test("a query's end saves a cost-state equal to its last result, in the fields the reader expects", async () => {
  const sessionCapture = await capture;
  const lastResult = sessionCapture.turnsAndClear.results.at(-1)!;
  assert.deepEqual(
    sessionCapture.turnsAndClear.savedTotals[lastResult.sessionId],
    [lastResult.totalCostUsd],
  );
  const costState = readSessionEntries(
    path.join(sessionCapture.sessionDir, `${lastResult.sessionId}.jsonl`),
  ).find((entry) => entry.type === "cost-state")!;
  const totals = costStateSessionTotals(costState);
  assert.ok(totals !== undefined, JSON.stringify(costState));
  assert.equal(totals.totalCostUsd, lastResult.totalCostUsd);
  // The reader drops no per-model field of the entry.
  assert.deepEqual(totals.modelTotals, costState.modelUsage);
  for (const usage of Object.values(
    costState.modelUsage as Record<string, object>,
  )) {
    assert.deepEqual(
      Object.keys(usage).sort(),
      [...MODEL_TOTALS_FIELDS].sort(),
    );
  }
});

test("a result's per-model fields are the totals' and the facts'; its key is the init frame's model", async () => {
  const { turnsAndClear } = await capture;
  const modelUsage = turnsAndClear.results[0]!.modelUsage;
  assert.deepEqual(Object.keys(modelUsage), [turnsAndClear.initModel]);
  assert.deepEqual(
    Object.keys(modelUsage[turnsAndClear.initModel]!).sort(),
    [...MODEL_TOTALS_FIELDS, ...MODEL_FACTS_FIELDS].sort(),
  );
});

test("a fork starts from its parent's saved total and saves its own", async () => {
  const sessionCapture = await capture;
  const forkResult = sessionCapture.fork.results[0]!;
  assert.notEqual(forkResult.sessionId, sessionCapture.originalId);
  assertRequests(forkResult.totalCostUsd, 3, sessionCapture);
  assert.deepEqual(sessionCapture.fork.savedTotals[forkResult.sessionId], [
    forkResult.totalCostUsd,
  ]);
  assert.equal(
    sessionCapture.fork.savedTotals[sessionCapture.originalId]!.length,
    1,
  );
});

test("a rewind (resumeSessionAt) continues the session's total", async () => {
  const sessionCapture = await capture;
  const rewindResult = sessionCapture.rewind.results[0]!;
  assert.equal(rewindResult.sessionId, sessionCapture.originalId);
  assertRequests(rewindResult.totalCostUsd, 3, sessionCapture);
});

test("a sub-agent's requests are in the main session's total", async () => {
  const sessionCapture = await capture;
  // The Agent call, the sub-agent's reply and the main loop's reply.
  assertRequests(
    sessionCapture.subAgent.results[0]!.totalCostUsd,
    6,
    sessionCapture,
  );
});
