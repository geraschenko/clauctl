/*
 * tail's session-file paths (docs/specs/tail-parity.md): dormant history,
 * live follow on the agent event stream (docs/specs/session-tracker.md, Data
 * flow 6), --until settlement, session rollover dedup, and byte-equivalence
 * of formatted output with `--json | format`. The events paths stay in
 * stream-commands.test.ts. The fake daemon's session is SESSION_ID_1.
 */

import { testEntryId, sessionIdN } from "./core/id-fixtures.ts";
import { newEntryId, type EntryId, type SessionId } from "./core/ids.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  freshSessionState,
  initialAgentState,
  nextAgentState,
} from "./core/agent-state/index.ts";
import type {
  AgentState,
  AgentEvent,
  GetEntriesResponse,
} from "./core/protocol/index.ts";
import { app } from "./app.ts";
import {
  RESPONSE_SENT,
  startProtocolServer,
} from "./core/protocol-server/index.ts";
import { runCliApp } from "./core/generated/cli.ts";
import {
  fakeProcess,
  type CapturedProcess,
} from "./core/generated/test-util.ts";
import { agentSocketPath, writeAgentRecord } from "./core/registry.ts";
import type { SessionEntry } from "./core/session/file.ts";
import { UntilSettlement } from "./commands/tail.ts";
import { entryEvent } from "./core/agent-state/agent-event-fixtures.ts";
import { assistantEntry, userEntry } from "./core/session/entry-fixtures.ts";

const ENTRY_ID_A = testEntryId("00000000-0000-4000-8000-00000000000a");
const ENTRY_ID_B = testEntryId("00000000-0000-4000-8000-00000000000b");
const ENTRY_ID_C = testEntryId("00000000-0000-4000-8000-00000000000c");
const ENTRY_ID_MISSING = testEntryId("00000000-0000-4000-8000-0000000000ff");

const SESSION_ID_1 = sessionIdN(1);
const SESSION_ID_2 = sessionIdN(2);

/** The fake daemon tracking SESSION_ID_1's file as the query file, announced and
 *  opened, nothing pending. */
function withFile(base: AgentState): AgentState {
  return {
    ...base,
    querySessionId: SESSION_ID_1,
    fileSessionId: SESSION_ID_1,
    sessions: { [SESSION_ID_1]: freshSessionState() },
  };
}

const IDLE_STATE = withFile(initialAgentState());
const BUSY_STATE = withFile({ ...initialAgentState(), activity: "working" });

/** `base` with its query file's leaf at `uuid`. */
function withLeaf(base: AgentState, entryId: EntryId): AgentState {
  return {
    ...base,
    sessions: {
      [SESSION_ID_1]: { ...freshSessionState(), treeLeaf: { entryId } },
    },
  };
}

/** A result, stamped as the hub stamps a uuid-less message. */
function resultEvent(sessionId: SessionId): AgentEvent {
  return {
    kind: "sdkFrame",
    nodeId: newEntryId(),
    // The state fold reads the running totals off every result.
    frame: {
      type: "result",
      session_id: sessionId,
      total_cost_usd: 0,
      modelUsage: {},
    } as unknown as SDKMessage,
  };
}

function assistantEvent(entryId: EntryId, sessionId: SessionId): AgentEvent {
  return {
    kind: "sdkFrame",
    frame: {
      type: "assistant",
      uuid: entryId,
      session_id: sessionId,
      message: { role: "assistant", content: [], usage: {} },
    } as unknown as SDKMessage,
  };
}

function fileChangedEvent(sessionId: SessionId): AgentEvent {
  return { kind: "sessionFileChanged", sessionId };
}

async function runCommand(argv: string[]): Promise<CapturedProcess> {
  const capture = fakeProcess(process.env);
  await runCliApp(app, argv, capture.proc);
  return capture;
}

function outputEntryIds(capture: CapturedProcess): (string | undefined)[] {
  return capture.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => (JSON.parse(line) as { uuid?: string }).uuid);
}

interface SessionSpec {
  sessionId: SessionId;
  entries: SessionEntry[];
}

async function writeSessionFiles(
  projectDir: string,
  sessions: SessionSpec[],
): Promise<void> {
  for (const session of sessions) {
    await writeFile(
      join(projectDir, `${session.sessionId}.jsonl`),
      session.entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
    );
  }
}

/** The fake daemon's `get-entries` answer: the latest session's entries
 *  after `since` (all of them when absent), every uuid, no leaf. */
function snapshotOf(
  sessions: SessionSpec[],
  since: unknown,
): GetEntriesResponse {
  const entries = sessions.at(-1)?.entries ?? [];
  const entryIds = entries.map((entry) => entry.uuid!);
  if (since === undefined) {
    return { entryIds, entries, leaf: null };
  }
  const index = entryIds.findIndex((entryId) => entryId === since);
  if (index === -1) {
    throw new Error(`since cursor ${String(since)} not found`);
  }
  return { entryIds, entries: entries.slice(index + 1), leaf: null };
}

/**
 * A registry with one agent whose session files exist on disk. `live`
 * additionally makes this process the daemon and stands up a protocol server
 * answering subscribe with `seed`, and the `"full"` get-entries with a
 * snapshot of the latest session file followed by `events` in the same chunk
 * (queued after the response, so they are live), optionally hanging up.
 */
async function withTailAgent(
  options: {
    live: boolean;
    seed?: AgentState;
    events?: AgentEvent[];
    hangUp?: boolean;
    sessions: SessionSpec[];
  },
  fn: (agentId: string, projectDir: string) => Promise<void>,
): Promise<void> {
  const previousDir = process.env.CLAUCTL_DIR;
  const dir = await mkdtemp(join(tmpdir(), "clauctl-tail-test-"));
  process.env.CLAUCTL_DIR = dir;
  const agentDir = join(dir, "abcdef");
  const projectDir = join(dir, "project");
  await mkdir(agentDir);
  await mkdir(projectDir);
  await writeSessionFiles(projectDir, options.sessions);
  await writeAgentRecord({
    id: "abcdef",
    createdAt: "2026-01-01T00:00:00.000Z",
    cwd: "/tmp",
    persistedOptions: {},
    sessions: options.sessions.map((session) => ({
      sessionId: session.sessionId,
      sessionFile: join(projectDir, `${session.sessionId}.jsonl`),
    })),
    daemonPid: options.live ? process.pid : 99999999,
    attachments: [],
    agentDir,
  });
  let daemonSocket: Socket | undefined;
  const server = options.live
    ? startProtocolServer(agentSocketPath(agentDir), (request, connection) => {
        if (request.type === "subscribe") {
          return Promise.resolve({ seed: options.seed ?? IDLE_STATE });
        }
        if (request.type === "get-entries" && "payload" in request) {
          const snapshot = snapshotOf(options.sessions, request.since);
          if (request.payload === "uuids") {
            return Promise.resolve({ entryIds: snapshot.entryIds, leaf: null });
          }
          connection.write(
            [
              JSON.stringify({ id: request.id, ok: true, data: snapshot }),
              ...(options.events ?? []).map((event) =>
                JSON.stringify({ event }),
              ),
              "",
            ].join("\n"),
          );
          if (options.hangUp) {
            daemonSocket!.end();
          }
          return Promise.resolve(RESPONSE_SENT);
        }
        return Promise.resolve("ok");
      })
    : undefined;
  server?.on("connection", (socket: Socket) => {
    daemonSocket = socket;
  });
  try {
    await fn("abcdef", projectDir);
  } finally {
    server?.close();
    daemonSocket?.destroy();
    if (previousDir === undefined) {
      delete process.env.CLAUCTL_DIR;
    } else {
      process.env.CLAUCTL_DIR = previousDir;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

test("dormant messages: formatted output equals --json piped through format", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_A, text: "first" }),
        userEntry({ uuid: ENTRY_ID_B, text: "second" }),
      ],
    },
  ];
  await withTailAgent({ live: false, sessions }, async (agentId) => {
    const json = await runCommand(["tail", "-t", agentId, "--json"]);
    assert.equal(json.proc.exitCode, 0);
    assert.deepEqual(outputEntryIds(json), [ENTRY_ID_A, ENTRY_ID_B]);

    const formatted = await runCommand(["tail", "-t", agentId]);
    assert.equal(formatted.proc.exitCode, 0);

    const jsonPath = join(tmpdir(), `clauctl-tail-test-${process.pid}.jsonl`);
    await writeFile(jsonPath, json.stdout);
    try {
      const piped = await runCommand(["format", "messages", jsonPath]);
      assert.equal(piped.proc.exitCode, 0);
      assert.equal(formatted.stdout, piped.stdout);
      assert.match(formatted.stdout, /\[cursor: /);
    } finally {
      await rm(jsonPath, { force: true });
    }
  });
});

test("dormant entries with a missing --since cursor names the uuid and file", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [userEntry({ uuid: ENTRY_ID_A, text: "only" })],
    },
  ];
  await withTailAgent({ live: false, sessions }, async (agentId) => {
    const result = await runCommand([
      "tail",
      "-t",
      agentId,
      "--type",
      "entries",
      "--since",
      ENTRY_ID_MISSING,
    ]);
    assert.equal(result.proc.exitCode, 1);
    assert.match(result.stderr, new RegExp(ENTRY_ID_MISSING));
    assert.ok(result.stderr.includes(`${SESSION_ID_1}.jsonl`));
  });
});

test("--since resolves a unique uuid prefix; ambiguity and bad syntax error", async () => {
  const ENTRY_ID_P1 = testEntryId("aa111111-0000-4000-8000-000000000001");
  const ENTRY_ID_P2 = testEntryId("aa222222-0000-4000-8000-000000000002");
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_P1, text: "first" }),
        userEntry({ uuid: ENTRY_ID_P2, text: "second" }),
      ],
    },
  ];
  await withTailAgent({ live: false, sessions }, async (agentId) => {
    const resolved = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--since",
      "aa1",
    ]);
    assert.equal(resolved.proc.exitCode, 0);
    assert.deepEqual(outputEntryIds(resolved), [ENTRY_ID_P2]);

    const ambiguous = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--since",
      "aa",
    ]);
    assert.equal(ambiguous.proc.exitCode, 1);
    assert.match(ambiguous.stderr, /ambiguous entry uuid prefix 'aa'/);
    assert.match(ambiguous.stderr, new RegExp(ENTRY_ID_P1));
    assert.match(ambiguous.stderr, new RegExp(ENTRY_ID_P2));

    const malformed = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--since",
      "zz",
    ]);
    assert.equal(malformed.proc.exitCode, 2);
  });
});

test("dormant --type events is an error; --since with events is a usage error", async () => {
  await withTailAgent({ live: false, sessions: [] }, async (agentId) => {
    const dormant = await runCommand([
      "tail",
      "-t",
      agentId,
      "--type",
      "events",
    ]);
    assert.equal(dormant.proc.exitCode, 1);
    assert.match(dormant.stderr, /dormant/);

    const usage = await runCommand([
      "tail",
      "-t",
      agentId,
      "--type",
      "events",
      "--since",
      ENTRY_ID_A,
    ]);
    assert.equal(usage.proc.exitCode, 2);
  });
});

test("live messages --timeout 0 prints the snapshot before the deadline", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_A, text: "first" }),
        userEntry({ uuid: ENTRY_ID_B, text: "second" }),
      ],
    },
  ];
  await withTailAgent({ live: true, sessions }, async (agentId) => {
    const result = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--timeout",
      "0",
    ]);
    assert.equal(result.proc.exitCode, 0);
    assert.deepEqual(outputEntryIds(result), [ENTRY_ID_A, ENTRY_ID_B]);
  });
});

test("live messages --since prints only entries after the cursor", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_A, text: "first" }),
        userEntry({ uuid: ENTRY_ID_B, text: "second" }),
      ],
    },
  ];
  await withTailAgent({ live: true, sessions }, async (agentId) => {
    const result = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--since",
      ENTRY_ID_A,
      "--timeout",
      "0",
    ]);
    assert.equal(result.proc.exitCode, 0);
    assert.deepEqual(outputEntryIds(result), [ENTRY_ID_B]);
  });
});

test("live --since resolves a uuid prefix through the daemon's uuids", async () => {
  const ENTRY_ID_P1 = testEntryId("aa111111-0000-4000-8000-000000000001");
  const ENTRY_ID_P2 = testEntryId("aa222222-0000-4000-8000-000000000002");
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_P1, text: "first" }),
        userEntry({ uuid: ENTRY_ID_P2, text: "second" }),
      ],
    },
  ];
  await withTailAgent({ live: true, sessions }, async (agentId) => {
    const result = await runCommand([
      "tail",
      "-t",
      agentId,
      "--json",
      "--since",
      "aa1",
      "--timeout",
      "0",
    ]);
    assert.equal(result.proc.exitCode, 0);
    assert.deepEqual(outputEntryIds(result), [ENTRY_ID_P2]);
  });
});

test("--until turn-end on an idle agent prints the snapshot and exits", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_A, text: "first" }),
        userEntry({ uuid: ENTRY_ID_B, text: "second" }),
      ],
    },
  ];
  await withTailAgent(
    { live: true, seed: withLeaf(IDLE_STATE, ENTRY_ID_B), sessions },
    async (agentId) => {
      const result = await runCommand([
        "tail",
        "-t",
        agentId,
        "--json",
        "--until",
        "turn-end",
      ]);
      assert.equal(result.proc.exitCode, 0);
      assert.deepEqual(outputEntryIds(result), [ENTRY_ID_A, ENTRY_ID_B]);
    },
  );
});

test("socket close during a messages follow is conclusive idleness", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [userEntry({ uuid: ENTRY_ID_A, text: "hello" })],
    },
  ];
  await withTailAgent(
    { live: true, seed: BUSY_STATE, hangUp: true, sessions },
    async (agentId) => {
      const result = await runCommand([
        "tail",
        "-t",
        agentId,
        "--until",
        "turn-end",
      ]);
      // The daemon hung up with the condition unmet; for a session-file tail
      // that is graceful completion, with the history flushed and a cursor.
      assert.equal(result.proc.exitCode, 0);
      assert.match(result.stdout, /hello/);
      assert.match(result.stdout, /\[cursor: /);
    },
  );
});

test("--until settles only once the query file has caught up", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [userEntry({ uuid: ENTRY_ID_A, text: "first" })],
    },
  ];
  await withTailAgent(
    {
      live: true,
      seed: BUSY_STATE,
      // The result meets the condition while B is pending on the query
      // stream; the sessionEntry for B settles the file and the stream.
      events: [
        assistantEvent(ENTRY_ID_B, SESSION_ID_1),
        resultEvent(SESSION_ID_1),
        entryEvent(
          assistantEntry({ uuid: ENTRY_ID_B, text: "reply" }),
          "expected",
        ),
      ],
      sessions,
    },
    async (agentId) => {
      const result = await runCommand([
        "tail",
        "-t",
        agentId,
        "--json",
        "--until",
        "turn-end",
      ]);
      assert.equal(result.proc.exitCode, 0);
      assert.deepEqual(outputEntryIds(result), [ENTRY_ID_A, ENTRY_ID_B]);
    },
  );
});

test("rollover: an entry re-persisted by the new file is not printed again", async () => {
  const sessions = [
    {
      sessionId: SESSION_ID_1,
      entries: [
        userEntry({ uuid: ENTRY_ID_A, text: "first" }),
        userEntry({ uuid: ENTRY_ID_B, text: "second" }),
      ],
    },
  ];
  await withTailAgent(
    {
      live: true,
      seed: BUSY_STATE,
      events: [
        fileChangedEvent(SESSION_ID_2),
        entryEvent(
          userEntry({ uuid: ENTRY_ID_B, text: "second again" }),
          "none",
        ),
        entryEvent(userEntry({ uuid: ENTRY_ID_C, text: "third" }), "none"),
        resultEvent(SESSION_ID_1),
      ],
      sessions,
    },
    async (agentId) => {
      const result = await runCommand([
        "tail",
        "-t",
        agentId,
        "--type",
        "entries",
        "--json",
        "--until",
        "turn-end",
      ]);
      assert.equal(result.proc.exitCode, 0);
      assert.deepEqual(outputEntryIds(result), [
        ENTRY_ID_A,
        ENTRY_ID_B,
        ENTRY_ID_C,
      ]);
    },
  );
});

test("UntilSettlement's settle deadline expires describing the query file", async () => {
  const settlement = new UntilSettlement({ kind: "turn-end" }, 50);
  try {
    // B is observed on the query stream only: the file has not caught up.
    const unsettled = nextAgentState(
      BUSY_STATE,
      assistantEvent(ENTRY_ID_B, SESSION_ID_1),
    );
    assert.equal(
      settlement.observe(resultEvent(SESSION_ID_1), unsettled),
      false,
    );
    await assert.rejects(settlement.expiry, (error: Error) => {
      assert.match(error.message, /did not settle within 50ms/);
      assert.match(error.message, new RegExp(ENTRY_ID_B));
      return true;
    });
  } finally {
    settlement.dispose();
  }
});
