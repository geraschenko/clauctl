/*
 * prompt's submission and gating paths (docs/specs/prompt-parity.md): detach
 * and --no-query fire-and-forget, the usage errors, the dequeue gate on both
 * the events and messages legs, the ungated /compact path, and the exit-code
 * classification (timeout → 3, close before condition → 1). The harness is
 * tail.test.ts's live-server pattern (the fake daemon's session is SESSION_S1)
 * plus a prompt responder returning the acceptance receipt; the daemon side
 * of the receipt is covered in request-handlers.test.ts.
 */

import { newEntryId, type EntryId } from "./core/ids.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState } from "./core/agent-state/index.ts";
import type {
  AgentState,
  AgentEvent,
  ProtocolRequestRecord,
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
import { entryIdN, sessionIdN, testEntryId } from "./core/id-fixtures.ts";
import { entryEvent } from "./core/agent-state/agent-event-fixtures.ts";
import { assistantEntry, userEntry } from "./core/session/entry-fixtures.ts";

const ENTRY_ID_A = testEntryId("00000000-0000-4000-8000-00000000000a");
const ENTRY_ID_B = testEntryId("00000000-0000-4000-8000-00000000000b");
const ENTRY_ID_H = testEntryId("00000000-0000-4000-8000-00000000000e");

const SESSION_S1 = sessionIdN(1);

/** Working, with SESSION_S1 as the query and tracked file. */
const BUSY_STATE: AgentState = {
  ...initialAgentState(),
  activity: "working",
  querySessionId: SESSION_S1,
  fileSessionId: SESSION_S1,
};

const RESULT_EVENT: AgentEvent = {
  kind: "sdkMessage",
  message: {
    type: "result",
    session_id: SESSION_S1,
  } as unknown as SDKMessage,
};

function userMessage(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  } as SDKUserMessage;
}

function queuedEvent(n: number, text: string): AgentEvent {
  return {
    kind: "userMessageQueued",
    nodeId: entryIdN(n),
    message: { ...userMessage(text), uuid: entryIdN(n) },
  };
}

function dequeuedEvent([first, ...rest]: [number, ...number[]]): AgentEvent {
  return {
    kind: "userMessageDequeued",
    delivery: "turn",
    entryIds: [entryIdN(first), ...rest.map(entryIdN)],
  };
}

function assistantEvent(entryId: EntryId): AgentEvent {
  return {
    kind: "sdkMessage",
    message: {
      type: "assistant",
      uuid: entryId,
      session_id: SESSION_S1,
      message: { role: "assistant", content: [], usage: {} },
    } as unknown as SDKMessage,
  };
}

async function runCommand(argv: string[]): Promise<CapturedProcess> {
  const capture = fakeProcess(process.env);
  await runCliApp(app, argv, capture.proc);
  return capture;
}

/**
 * A registry with one live agent (this process is its "daemon") and an
 * protocol server: subscribe is answered with `seed` then `events` in a
 * single chunk (already queued when subscribe resolves); the prompt request
 * is answered by `onPrompt`. `sessionEntries` are on-disk history before
 * the run.
 */
async function withPromptAgent(
  options: {
    seed?: AgentState;
    events?: AgentEvent[];
    hangUp?: boolean;
    sessionEntries?: SessionEntry[];
    onPrompt?: (request: ProtocolRequestRecord) => Promise<unknown>;
  },
  fn: (agentId: string) => Promise<void>,
): Promise<void> {
  const previousDir = process.env.CLAUCTL_DIR;
  const dir = await mkdtemp(join(tmpdir(), "clauctl-prompt-test-"));
  process.env.CLAUCTL_DIR = dir;
  const agentDir = join(dir, "abcdef");
  const projectDir = join(dir, "project");
  await mkdir(agentDir);
  await mkdir(projectDir);
  const sessionFile = join(projectDir, `${SESSION_S1}.jsonl`);
  await writeFile(
    sessionFile,
    (options.sessionEntries ?? [])
      .map((entry) => `${JSON.stringify(entry)}\n`)
      .join(""),
  );
  await writeAgentRecord({
    id: "abcdef",
    createdAt: "2026-01-01T00:00:00.000Z",
    cwd: "/tmp",
    persistedOptions: {},
    sessions: [{ sessionId: SESSION_S1, sessionFile }],
    daemonPid: process.pid,
    attachments: [],
    agentDir,
  });
  let subscribedSocket: Socket | undefined;
  let latestSocket: Socket | undefined;
  const server = startProtocolServer(
    agentSocketPath(agentDir),
    async (request, connection) => {
      if (request.type === "subscribe") {
        subscribedSocket = latestSocket;
        connection.write(
          [
            JSON.stringify({
              id: request.id,
              ok: true,
              data: { seed: options.seed ?? initialAgentState() },
            }),
            ...(options.events ?? []).map((event) => JSON.stringify({ event })),
            "",
          ].join("\n"),
        );
        if (options.hangUp) {
          subscribedSocket!.end();
        }
        return RESPONSE_SENT;
      }
      if (request.type === "prompt" && options.onPrompt !== undefined) {
        return await options.onPrompt(request);
      }
      return "ok";
    },
  );
  server.on("connection", (socket: Socket) => {
    latestSocket = socket;
  });
  try {
    await fn("abcdef");
  } finally {
    server.close();
    subscribedSocket?.destroy();
    latestSocket?.destroy();
    if (previousDir === undefined) {
      delete process.env.CLAUCTL_DIR;
    } else {
      process.env.CLAUCTL_DIR = previousDir;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

test("--detach submits and prints nothing", async () => {
  const seen: ProtocolRequestRecord[] = [];
  await withPromptAgent(
    {
      onPrompt: (request) => {
        seen.push(request);
        return Promise.resolve({ id: entryIdN(1) });
      },
    },
    async (agentId) => {
      const result = await runCommand(["prompt", "-t", agentId, "-d", "hi"]);
      assert.equal(result.proc.exitCode, 0);
      assert.equal(result.stdout, "");
      assert.equal(seen.length, 1);
      assert.equal((seen[0] as { content?: unknown }).content, "hi");
    },
  );
});

test("--no-query implies detach and sends shouldQuery: false", async () => {
  const seen: ProtocolRequestRecord[] = [];
  await withPromptAgent(
    {
      onPrompt: (request) => {
        seen.push(request);
        return Promise.resolve({ id: entryIdN(1) });
      },
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--no-query",
        "note",
      ]);
      assert.equal(result.proc.exitCode, 0);
      assert.equal(result.stdout, "");
      assert.equal((seen[0] as { shouldQuery?: unknown }).shouldQuery, false);
    },
  );
});

test("detach combined with stream flags is a usage error", async () => {
  await withPromptAgent({}, async (agentId) => {
    for (const extra of [
      ["--until", "turn-end"],
      ["--json"],
      ["--type", "events"],
      ["--timeout", "1"],
    ]) {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "-d",
        ...extra,
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 2, extra.join(" "));
    }
    const noQuery = await runCommand([
      "prompt",
      "-t",
      agentId,
      "--no-query",
      "--json",
      "hi",
    ]);
    assert.equal(noQuery.proc.exitCode, 2);
  });
});

test("events leg starts at our dequeue, inclusive, and ends at the result", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      // Pre-gate noise (another turn's activity and our queued echo) must be
      // suppressed; the window opens at the dequeue carrying our id.
      events: [
        assistantEvent(ENTRY_ID_A),
        queuedEvent(1, "hi"),
        dequeuedEvent([1]),
        RESULT_EVENT,
      ],
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--type",
        "events",
        "--json",
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 0);
      const kinds = result.stdoutChunks.map(
        (line) => (JSON.parse(line) as { event: AgentEvent }).event.kind,
      );
      assert.deepEqual(kinds, ["userMessageDequeued", "sdkMessage"]);
    },
  );
});

test("a dequeue without our id does not open the gate; --timeout exits 3", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      events: [queuedEvent(1, "hi"), dequeuedEvent([7]), RESULT_EVENT],
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--type",
        "events",
        "--json",
        "--timeout",
        "0.05",
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 3);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /not met within/);
    },
  );
});

test("messages leg renders only our turn's entries, not history", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      // History (UUID_H) is in the snapshot the daemon would serve, never on
      // the stream; our turn's entries arrive live after the dequeue, the
      // assistant one with its twin ahead of it.
      events: [
        queuedEvent(1, "hi"),
        dequeuedEvent([1]),
        entryEvent(userEntry(ENTRY_ID_A, "our user"), "none"),
        assistantEvent(ENTRY_ID_B),
        entryEvent(assistantEntry(ENTRY_ID_B, "reply"), "expected"),
        RESULT_EVENT,
      ],
      sessionEntries: [userEntry(ENTRY_ID_H, "history")],
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--json",
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 0);
      const uuids = result.stdout
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => (JSON.parse(line) as { uuid?: string }).uuid);
      assert.deepEqual(uuids, [ENTRY_ID_A, ENTRY_ID_B]);
    },
  );
});

test("/compact has no receipt and streams ungated until the result", async () => {
  const compactSent: AgentEvent = {
    kind: "compactSent",
    nodeId: newEntryId(),
    message: userMessage("/compact"),
  };
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      events: [compactSent, RESULT_EVENT],
      // No data: the daemon's /compact path bypasses the queue model.
      onPrompt: () => Promise.resolve(undefined),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--type",
        "events",
        "--json",
        "/compact",
      ]);
      assert.equal(result.proc.exitCode, 0);
      const kinds = result.stdoutChunks.map(
        (line) => (JSON.parse(line) as { event: AgentEvent }).event.kind,
      );
      assert.deepEqual(kinds, ["compactSent", "sdkMessage"]);
    },
  );
});

test("a stream close before the condition is met fails", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      events: [queuedEvent(1, "hi")],
      hangUp: true,
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      const result = await runCommand(["prompt", "-t", agentId, "hi"]);
      assert.equal(result.proc.exitCode, 1);
      assert.match(result.stderr, /closed before condition met/);
    },
  );
});

test("a malformed receipt is an internal error", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      onPrompt: () => Promise.resolve("ok"),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--type",
        "events",
        "--json",
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 1);
      assert.match(result.stderr, /malformed prompt receipt/);
    },
  );
});

/** Working, with a main-agent ask pending on its only tool in flight. */
const ASKING_STATE: AgentState = {
  ...BUSY_STATE,
  unresolvedToolUses: ["toolu_ask"],
  pendingPermissions: [
    {
      toolUseId: "toolu_ask",
      toolName: "Bash",
      input: { command: "rm -rf /tmp/x" },
      arrivedAt: 0,
      suggestions: [],
    },
  ],
};

test("stopped on an ask at the seed: the prompt is not submitted and exits 4 listing the ask", async () => {
  let submitted = false;
  await withPromptAgent(
    {
      seed: ASKING_STATE,
      onPrompt: () => {
        submitted = true;
        return Promise.resolve({ id: entryIdN(1) });
      },
    },
    async (agentId) => {
      for (const type of ["messages", "events"]) {
        const result = await runCommand([
          "prompt",
          "-t",
          agentId,
          "--type",
          type,
          "hi",
        ]);
        assert.equal(result.proc.exitCode, 4, type);
        assert.match(
          result.stderr,
          /stopped on a permission ask:\n\[pending permission toolu_ask: Bash\(/,
        );
      }
      assert.equal(submitted, false);
    },
  );
});

test("an ask after the gate opens stops the events leg with exit 4", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      events: [
        queuedEvent(1, "hi"),
        dequeuedEvent([1]),
        {
          kind: "sdkMessage",
          message: {
            type: "assistant",
            uuid: ENTRY_ID_A,
            session_id: SESSION_S1,
            parent_tool_use_id: null,
            message: {
              role: "assistant",
              content: [
                { type: "tool_use", id: "toolu_ask", name: "Bash", input: {} },
              ],
              usage: {},
            },
          } as unknown as SDKMessage,
        },
        {
          kind: "permissionRequested",
          nodeId: ENTRY_ID_B,
          request: ASKING_STATE.pendingPermissions[0]!,
        },
      ],
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      const result = await runCommand([
        "prompt",
        "-t",
        agentId,
        "--type",
        "events",
        "--json",
        "hi",
      ]);
      assert.equal(result.proc.exitCode, 4);
      assert.match(result.stderr, /pending permission toolu_ask/);
    },
  );
});

test("an ask before our prompt is dequeued exits 5: the prompt stays queued", async () => {
  await withPromptAgent(
    {
      seed: BUSY_STATE,
      events: [
        queuedEvent(1, "hi"),
        {
          kind: "sdkMessage",
          message: {
            type: "assistant",
            uuid: ENTRY_ID_A,
            session_id: SESSION_S1,
            parent_tool_use_id: null,
            message: {
              role: "assistant",
              content: [
                { type: "tool_use", id: "toolu_ask", name: "Bash", input: {} },
              ],
              usage: {},
            },
          } as unknown as SDKMessage,
        },
        {
          kind: "permissionRequested",
          nodeId: ENTRY_ID_B,
          request: ASKING_STATE.pendingPermissions[0]!,
        },
      ],
      onPrompt: () => Promise.resolve({ id: entryIdN(1) }),
    },
    async (agentId) => {
      for (const type of ["messages", "events"]) {
        const result = await runCommand([
          "prompt",
          "-t",
          agentId,
          "--type",
          type,
          "hi",
        ]);
        assert.equal(result.proc.exitCode, 5, type);
        assert.match(
          result.stderr,
          /prompt queued; stopped on a permission ask:\n\[pending permission toolu_ask: Bash\(/,
        );
      }
    },
  );
});
