/**
 * Probe ids in comments (e.g. P9 c) cite the experiments in
 * docs/derisk/compact-boundary-injection/FINDINGS.md that established each
 * behavior.
 */

import { sessionIdN } from "../id-fixtures.ts";
import {
  UUID_PATTERN,
  newEntryId,
  newSessionId,
  type EntryId,
  type SessionId,
} from "../ids.ts";
import assert from "node:assert/strict";
import fs, {
  appendFileSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type {
  HookJSONOutput,
  PermissionResult,
  Query,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState, settled } from "../agent-state/index.ts";
import type {
  GetContextResponse,
  GetEntriesResponse,
  AgentEvent,
  ProtocolRequestRecord,
  SetContextResponse,
  SubscribeAttachment,
  SubscribeWithHistoryResponse,
} from "../protocol/index.ts";
import type { TreeNodeRef } from "../tree/nodes.ts";
import { compactBoundaryOf } from "../tree/relink.ts";
import type { PersistedOptions } from "../options.ts";
import {
  readSessionEntries,
  sessionFilePath,
  type SessionEntry,
} from "../session/file.ts";
import { AnomalyRecorder } from "./anomaly-bundle.ts";
import { EventHub } from "./event-hub.ts";
import { PermissionBroker } from "./permission-broker.ts";
import {
  createRequestHandler,
  type RequestHandlerDeps,
} from "./request-handlers.ts";
import { RwGate } from "./rw-gate.ts";
import { RESPONSE_SENT, type ProtocolConnection } from "./protocol-server.ts";
import { TrackedSessionLog } from "./tracked-session-log.ts";
import type { TurnQueue } from "./turn-queue.ts";
import { tempDir } from "../../test-support/temp-dir.ts";
import {
  assistantEntry,
  boundaryEntry,
  summaryEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

// --- fixture ---------------------------------------------------------------

interface Fixture {
  handle: (
    request: ProtocolRequestRecord,
    connection?: ProtocolConnection,
  ) => Promise<unknown>;
  eventHub: EventHub;
  pushedMessages: SDKUserMessage[];
  persistedOptionsWrites: PersistedOptions[];
  /** Every hub event except the session log's own (`sessionFileChanged`,
   *  `scanComplete`, `sessionEntry`), which every file write produces. */
  emittedEvents: AgentEvent[];
  teardowns: number;
  restarts: string[];
  registeredAttachments: SubscribeAttachment[];
  deregisteredAttachments: SubscribeAttachment[];
  sessionId: SessionId;
  file: string;
  permissionBroker: PermissionBroker;
  /** The history a (re)started daemon finds on disk: writes the file and
   *  starts tracking it (scanned, so excluded from query matching). Once
   *  per fixture. */
  writeEntries: (entries: SessionEntry[]) => void;
  /** What the CLI writes while running: appended after the scan and
   *  drained into the tracker. */
  appendEntries: (entries: SessionEntry[]) => void;
}

interface FixtureOptions {
  claudeQuery?: Partial<Query>;
  /** Initial persisted options (default {}). */
  persistedOptions?: PersistedOptions;
  withSession?: boolean;
  teardownQuery?: () => Promise<void>;
  restartQuery?: () => Promise<void>;
}

const LOG_EVENT_KINDS = new Set<AgentEvent["kind"]>([
  "sessionFileChanged",
  "scanComplete",
  "sessionEntry",
]);

function createFixture(t: TestContext, options: FixtureOptions = {}): Fixture {
  const pushedMessages: SDKUserMessage[] = [];
  const persistedOptionsWrites: PersistedOptions[] = [];
  let persistedOptions: PersistedOptions = options.persistedOptions ?? {};
  const sessionId = newSessionId();
  const cwd = "/work/fixture";
  const configDir = tempDir("rh", t);
  // Settings resolution reads CLAUDE_CONFIG_DIR at call time; tests in one
  // file run sequentially, so this does not race.
  process.env.CLAUDE_CONFIG_DIR = configDir;
  const file = sessionFilePath(configDir, cwd, sessionId);
  mkdirSync(join(configDir, "projects", "-work-fixture"), { recursive: true });
  const eventHub: EventHub = new EventHub({
    seed: {
      ...initialAgentState(),
      cwd,
      ...(options.withSession !== false && { querySessionId: sessionId }),
    },
    deliver: (message) => pushedMessages.push(message),
    tracker: () => trackedLog.tracker,
    log: () => {},
    anomalies: new AnomalyRecorder(configDir),
  });
  const failLoudly = (message: string): never => {
    throw new Error(`unexpected daemon-log diagnostic: ${message}`);
  };
  const gate = new RwGate();
  const trackedLog: TrackedSessionLog = new TrackedSessionLog({
    eventHub,
    gate,
    sessionFilePath: (id) => sessionFilePath(configDir, cwd, id),
    onInvalid: failLoudly,
    log: failLoudly,
  });
  t.after(() => trackedLog.close());
  const emittedEvents: AgentEvent[] = [];
  eventHub.subscribe((event) => {
    if (!LOG_EVENT_KINDS.has(event.kind)) {
      emittedEvents.push(event);
    }
  });
  const serialize = (entries: SessionEntry[]): string =>
    entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  let isStarted = false;
  const fixture: Fixture = {
    handle: (request, connection = { write: () => {}, onClose: () => {} }) =>
      handler(request, connection),
    eventHub,
    pushedMessages,
    persistedOptionsWrites,
    emittedEvents,
    teardowns: 0,
    restarts: [],
    registeredAttachments: [],
    deregisteredAttachments: [],
    sessionId,
    file,
    permissionBroker: new PermissionBroker(eventHub),
    writeEntries: (entries) => {
      assert.equal(isStarted, false, "writeEntries is the pre-start history");
      isStarted = true;
      writeFileSync(file, serialize(entries));
      trackedLog.start(sessionId);
    },
    appendEntries: (entries) => {
      appendFileSync(file, serialize(entries));
      trackedLog.drain();
    },
  };
  const deps: RequestHandlerDeps = {
    getQuery: () => (options.claudeQuery ?? {}) as Query,
    eventHub,
    gate,
    // The compact path only pushes; a recording stub suffices.
    getTurnQueue: () =>
      ({
        push: (message: SDKUserMessage) => pushedMessages.push(message),
      }) as unknown as TurnQueue,
    cwd,
    log: failLoudly,
    getPersistedOptions: () => persistedOptions,
    setPersistedOptions: (next) => {
      persistedOptions = next;
      persistedOptionsWrites.push(next);
    },
    sessionFilePath: (id) => sessionFilePath(configDir, cwd, id),
    teardownQuery: async () => {
      fixture.teardowns += 1;
      await options.teardownQuery?.();
    },
    restartQuery: async (resume) => {
      fixture.restarts.push(resume);
      await options.restartQuery?.();
    },
    trackedLog,
    permissionBroker: fixture.permissionBroker,
    registerAttachment: (info) => {
      fixture.registeredAttachments.push(info);
      return () => fixture.deregisteredAttachments.push(info);
    },
  };
  const handler = createRequestHandler(deps);
  return fixture;
}

/** Uuids of the get-context response (at the leaf, or at `at`). */
async function contextEntryIds(
  fixture: Fixture,
  at?: TreeNodeRef,
): Promise<(EntryId | undefined)[]> {
  const slice = (await fixture.handle({
    type: "get-context",
    payload: "full",
    ...(at !== undefined && { at }),
    id: "g",
  })) as GetContextResponse;
  return slice.entries!.map((entry) => entry.uuid);
}

function userMessage(): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: "hello" },
    parent_tool_use_id: null,
  };
}

/** A linear two-turn session: u1 → a1 → u2 → a2. */
function linearSession(fixture: Fixture): {
  u1: SessionEntry & { uuid: EntryId };
  a1: SessionEntry & { uuid: EntryId };
  u2: SessionEntry & { uuid: EntryId };
  a2: SessionEntry & { uuid: EntryId };
} {
  const u1 = userEntry({
    sessionId: fixture.sessionId,
    text: "first question",
  });
  const a1 = assistantEntry({
    parentUuid: u1.uuid,
    sessionId: fixture.sessionId,
  });
  const u2 = userEntry({
    parentUuid: a1.uuid,
    sessionId: fixture.sessionId,
    text: "second question",
  });
  const a2 = assistantEntry({
    parentUuid: u2.uuid,
    sessionId: fixture.sessionId,
  });
  fixture.writeEntries([u1, a1, u2, a2]);
  return { u1, a1, u2, a2 };
}

// --- pre-existing request semantics ------------------------------------------

test("prompt delivers through the hub and returns the acceptance receipt", async (t) => {
  const fixture = createFixture(t);
  const result = await fixture.handle({
    type: "prompt",
    content: "hi",
    id: "r1",
  });
  assert.equal(fixture.pushedMessages.length, 1);
  assert.match(fixture.pushedMessages[0]!.uuid!, UUID_PATTERN);
  assert.deepEqual(result, { id: fixture.pushedMessages[0]!.uuid });
  assert.deepEqual(fixture.pushedMessages[0]!.origin, { kind: "human" });
  assert.equal(fixture.eventHub.agentState.activity, "pending");
});

test("/compact while idle pushes directly and emits compactSent", async (t) => {
  const fixture = createFixture(t);
  await fixture.handle({ type: "prompt", content: "/compact", id: "r1" });
  assert.equal(fixture.pushedMessages.length, 1);
  assert.deepEqual(fixture.pushedMessages[0]!.origin, { kind: "human" });
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["compactSent"], // no queued/dequeued pair
  );
  assert.equal(fixture.eventHub.agentState.activity, "compacting");
});

test("permission-response settles the pending ask; a non-pending id or malformed decision is rejected", async (t) => {
  const fixture = createFixture(t);
  const request = {
    toolUseId: "toolu_1",
    toolName: "Bash",
    input: { command: "ls" },
    arrivedAt: 0,
    suggestions: [],
  };
  const permissionResult = fixture.permissionBroker.request(
    request,
    new AbortController().signal,
  );
  assert.equal(fixture.eventHub.agentState.pendingPermissions.length, 1);
  await assert.rejects(
    fixture.handle({
      type: "permission-response",
      toolUseId: "toolu_1",
      // Untyped on the wire: the handler validates before the SDK sees it.
      decision: {
        behavior: "allow",
        updatedPermissions: [{ type: "setMode" } as never],
      },
      id: "p0",
    }),
    /updatedPermissions\[0\]\.destination/,
  );
  assert.equal(fixture.eventHub.agentState.pendingPermissions.length, 1);
  await fixture.handle({
    type: "permission-response",
    toolUseId: "toolu_1",
    decision: { behavior: "deny", message: "no" },
    id: "p1",
  });
  assert.deepEqual(await permissionResult, { behavior: "deny", message: "no" });
  assert.deepEqual(fixture.eventHub.agentState.pendingPermissions, []);
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["permissionRequested", "permissionResolved"],
  );
  await assert.rejects(
    fixture.handle({
      type: "permission-response",
      toolUseId: "toolu_1",
      decision: { behavior: "deny", message: "again" },
      id: "p2",
    }),
    /permission not pending/,
  );
});

/** Parks a Bash ask for `toolUseId` with the fixture's broker. */
function parkAsk(
  fixture: Fixture,
  toolUseId: string,
): Promise<PermissionResult> {
  return fixture.permissionBroker.request(
    {
      toolUseId,
      toolName: "Bash",
      input: { command: "ls" },
      arrivedAt: 0,
      suggestions: [],
    },
    new AbortController().signal,
  );
}

/** What the broker's PostToolUse hook hands the agent for `toolUseId`. */
async function postToolUseOutput(
  fixture: Fixture,
  toolUseId: string,
): Promise<HookJSONOutput> {
  const hook =
    fixture.permissionBroker.feedbackHooks.PostToolUse?.[0]?.hooks[0];
  assert.ok(hook !== undefined);
  return hook(
    {
      hook_event_name: "PostToolUse",
      session_id: sessionIdN(1),
      transcript_path: "/t",
      cwd: "/",
      tool_name: "Bash",
      tool_input: {},
      tool_response: {},
      tool_use_id: toolUseId,
    },
    toolUseId,
    { signal: new AbortController().signal },
  );
}

test("permission-response feedback: non-string or with a deny is rejected and the ask stays pending; with an allow it settles", async (t) => {
  const fixture = createFixture(t);
  const permissionResult = parkAsk(fixture, "toolu_1");
  await assert.rejects(
    fixture.handle({
      type: "permission-response",
      toolUseId: "toolu_1",
      decision: { behavior: "allow" },
      feedback: 5 as unknown as string,
      id: "p0",
    }),
    /feedback must be a string/,
  );
  await assert.rejects(
    fixture.handle({
      type: "permission-response",
      toolUseId: "toolu_1",
      decision: { behavior: "deny", message: "no" },
      feedback: "ok",
      id: "p1",
    }),
    /feedback is for an allow; a deny carries its text in decision\.message/,
  );
  assert.equal(fixture.eventHub.agentState.pendingPermissions.length, 1);
  await fixture.handle({
    type: "permission-response",
    toolUseId: "toolu_1",
    decision: { behavior: "allow" },
    feedback: "ok",
    id: "p2",
  });
  assert.deepEqual(await permissionResult, { behavior: "allow" });
  assert.deepEqual(await postToolUseOutput(fixture, "toolu_1"), {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: "The user approved this tool call and added: ok",
    },
  });
});

test("permission-response feedback: empty is no feedback, with an allow or a deny", async (t) => {
  const fixture = createFixture(t);
  const allowResult = parkAsk(fixture, "toolu_1");
  const denyResult = parkAsk(fixture, "toolu_2");
  await fixture.handle({
    type: "permission-response",
    toolUseId: "toolu_1",
    decision: { behavior: "allow" },
    feedback: "",
    id: "p0",
  });
  await fixture.handle({
    type: "permission-response",
    toolUseId: "toolu_2",
    decision: { behavior: "deny", message: "no" },
    feedback: "",
    id: "p1",
  });
  assert.deepEqual(await allowResult, { behavior: "allow" });
  assert.deepEqual(await denyResult, { behavior: "deny", message: "no" });
  assert.deepEqual(await postToolUseOutput(fixture, "toolu_1"), {});
});

test("/compact is rejected when not idle", async (t) => {
  const fixture = createFixture(t);
  fixture.eventHub.deliverUserMessage(userMessage());
  assert.equal(fixture.eventHub.agentState.activity, "pending");
  await assert.rejects(
    fixture.handle({ type: "prompt", content: "/compact", id: "r2" }),
    /requires an idle assistant/,
  );
});

test("subscribe writes its own response carrying events.agentState", async (t) => {
  const fixture = createFixture(t);
  fixture.eventHub.deliverUserMessage(userMessage());
  const connectionLines: string[] = [];
  const connection: ProtocolConnection = {
    write: (line) => connectionLines.push(line),
    onClose: () => {},
  };
  const result = await fixture.handle(
    { type: "subscribe", id: "s1" },
    connection,
  );
  assert.equal(result, RESPONSE_SENT);
  const response = JSON.parse(connectionLines[0]!) as {
    id: string;
    ok: boolean;
    data: unknown;
  };
  assert.equal(response.id, "s1");
  assert.equal(response.ok, true);
  assert.deepEqual(response.data, {
    seed: JSON.parse(JSON.stringify(fixture.eventHub.agentState)),
  });
  // The attached sink receives every later event.
  fixture.eventHub.emit({ kind: "interruptSent" });
  assert.equal(connectionLines.length, 2);
  // Bare subscribe (tail) registers no attachment.
  assert.equal(fixture.registeredAttachments.length, 0);
});

/** The response to a `subscribe-with-history` sent on a new connection. The
 *  handler writes it before `handle` returns, so no await is needed. */
function subscribeWithHistory(fixture: Fixture): SubscribeWithHistoryResponse {
  const connectionLines: string[] = [];
  void fixture.handle(
    { type: "subscribe-with-history", id: "h" },
    { write: (line) => connectionLines.push(line), onClose: () => {} },
  );
  const response = JSON.parse(connectionLines[0]!) as {
    data: SubscribeWithHistoryResponse;
  };
  return response.data;
}

// A subscriber gets each entry exactly once when the history holds the
// entries whose `sessionEntry` events went out before the subscribe, and
// no others. An entry missing from the history is lost, because its event
// is not sent again. An extra entry arrives a second time as an event.
//
// The daemon answers without waiting for the session file to settle, so
// this has to hold whenever a subscribe can be handled. A real subscribe
// is handled between two synchronous runs of the daemon, and a scan or a
// drain emits all its entries in one run. The test subscribes from inside
// the delivery of each session-log event instead, which also covers the
// points between two entries of one run. Passing there shows that the
// tracker's index and the emitted events advance together entry by entry,
// so the guarantee does not depend on a run staying synchronous.
test("subscribe-with-history returns exactly the entries already emitted as events, at every event of a scan and a drain", async (t) => {
  const fixture = createFixture(t);
  const emittedEntries: SessionEntry[] = [];
  const assertHistoryIsEmittedEntries = (): void => {
    const { seed, historyEntries } = subscribeWithHistory(fixture);
    assert.deepEqual(
      seed,
      JSON.parse(JSON.stringify(fixture.eventHub.agentState)),
    );
    assert.deepEqual(historyEntries, emittedEntries);
  };
  fixture.eventHub.subscribe((event) => {
    if (event.kind === "sessionEntry") {
      emittedEntries.push(event.entry);
    }
    if (LOG_EVENT_KINDS.has(event.kind)) {
      assertHistoryIsEmittedEntries();
    }
  });
  assertHistoryIsEmittedEntries(); // no tracked file yet
  const { a2 } = linearSession(fixture); // the scan: four entries in one run
  assertHistoryIsEmittedEntries();
  const u3 = userEntry({
    parentUuid: a2.uuid,
    sessionId: fixture.sessionId,
    text: "third question",
  });
  fixture.appendEntries([
    u3,
    assistantEntry({ parentUuid: u3.uuid, sessionId: fixture.sessionId }),
  ]);
  assertHistoryIsEmittedEntries();
  assert.equal(emittedEntries.length, 6);
});

test("subscribe-with-history attaches the event sink and registers the attachment", async (t) => {
  const fixture = createFixture(t);
  const connectionLines: string[] = [];
  const subscribeResult = fixture.handle(
    {
      type: "subscribe-with-history",
      attachment: { pid: 4242, client: "clauctl attach" },
      id: "h1",
    },
    { write: (line) => connectionLines.push(line), onClose: () => {} },
  );
  // The sink attaches in the response's synchronous section: an event
  // emitted before the handler's promise settles already reaches it.
  fixture.eventHub.emit({ kind: "interruptSent" });
  assert.equal(connectionLines.length, 2);
  assert.equal(await subscribeResult, RESPONSE_SENT);
  assert.deepEqual(fixture.registeredAttachments, [
    { pid: 4242, client: "clauctl attach" },
  ]);
});

test("subscribe with an attachment registers it and deregisters on connection close", async (t) => {
  const fixture = createFixture(t);
  const closers: Array<() => void> = [];
  const connection: ProtocolConnection = {
    write: () => {},
    onClose: (callback) => closers.push(callback),
  };
  const result = await fixture.handle(
    {
      type: "subscribe",
      attachment: { pid: 4242, client: "clauctl attach" },
      id: "s1",
    },
    connection,
  );
  assert.equal(result, RESPONSE_SENT);
  assert.deepEqual(fixture.registeredAttachments, [
    { pid: 4242, client: "clauctl attach" },
  ]);
  assert.deepEqual(fixture.deregisteredAttachments, []);
  for (const close of closers) {
    close();
  }
  assert.deepEqual(fixture.deregisteredAttachments, [
    { pid: 4242, client: "clauctl attach" },
  ]);
});

test("subscribe rejects a malformed attachment before any side effect", async (t) => {
  const fixture = createFixture(t);
  const connectionLines: string[] = [];
  const connection: ProtocolConnection = {
    write: (line) => connectionLines.push(line),
    onClose: () => {},
  };
  await assert.rejects(
    fixture.handle(
      {
        type: "subscribe",
        attachment: { pid: "not-a-number", client: 7 },
        id: "s1",
      } as unknown as ProtocolRequestRecord,
      connection,
    ),
    /attachment must be \{ pid: number, client: string \}/,
  );
  assert.equal(fixture.registeredAttachments.length, 0);
  assert.equal(connectionLines.length, 0); // no seed response was written
});

// runRead's switch has no default, so without the explicit rejection an
// unknown type would fall through to `ok: true` — an old CLI's archive would
// take a false "wait-idle" acknowledgement as "idle" and SIGTERM a busy agent.
test("an unknown request type (e.g. legacy wait-idle) is rejected, not acknowledged", async (t) => {
  const fixture = createFixture(t);
  await assert.rejects(
    fixture.handle({
      type: "wait-idle",
      id: "w1",
    } as unknown as ProtocolRequestRecord),
    /unknown request type: wait-idle/,
  );
  // Inherited property names must not classify as known request types (the
  // type tables are consulted with hasOwn, not `in`).
  await assert.rejects(
    fixture.handle({
      type: "constructor",
      id: "w2",
    } as unknown as ProtocolRequestRecord),
    /unknown request type: constructor/,
  );
});

test("get-context with no session returns [] without touching the transcript", async (t) => {
  const fixture = createFixture(t, { withSession: false });
  assert.deepEqual(
    await fixture.handle({ type: "get-context", payload: "full", id: "g1" }),
    { refs: [], entries: [] },
  );
});

test("interrupt returns the SDK queue-survival receipt and emits its event", async (t) => {
  const stillQueued = [newEntryId(), newEntryId()];
  const fixture = createFixture(t, {
    claudeQuery: {
      interrupt: async () => ({ still_queued: stillQueued }),
    },
  });
  assert.deepEqual(await fixture.handle({ type: "interrupt", id: "i1" }), {
    still_queued: stillQueued,
  });
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["interruptSent"],
  );
});

test("two in-flight mutations do not interleave: apply and persist run as a chain", async (t) => {
  const order: string[] = [];
  const gates: Array<() => void> = [];
  const claudeQuery: Partial<Query> = {
    setModel: (model?: string) => {
      order.push(`apply:${model}`);
      return new Promise((resolve) => gates.push(() => resolve(undefined)));
    },
  };
  const fixture = createFixture(t, { claudeQuery });
  const firstSetModelResponse = fixture.handle({
    type: "set-model",
    model: "a",
    id: "m1",
  });
  const secondSetModelResponse = fixture.handle({
    type: "set-model",
    model: "b",
    id: "m2",
  });
  // Flush microtasks so both handlers reach the chain, then check that only
  // the first apply has started; the second waits on the chain.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["apply:a"]);
  gates.shift()!();
  await firstSetModelResponse;
  assert.deepEqual(order, ["apply:a", "apply:b"]);
  gates.shift()!();
  await secondSetModelResponse;
  assert.deepEqual(
    fixture.persistedOptionsWrites.map((options) => options.model),
    ["a", "b"],
  );
});

test("a failed mutation rejects its requester without poisoning the chain", async (t) => {
  let calls = 0;
  const claudeQuery: Partial<Query> = {
    setModel: () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("boom"))
        : Promise.resolve(undefined);
    },
  };
  const fixture = createFixture(t, { claudeQuery });
  await assert.rejects(
    fixture.handle({ type: "set-model", model: "a", id: "m1" }),
  );
  await fixture.handle({ type: "set-model", model: "b", id: "m2" });
  assert.deepEqual(
    fixture.persistedOptionsWrites.map((options) => options.model),
    ["b"],
  );
});

test("apply-flag-settings effortLevel null emits the resolved post-clear level", async (t) => {
  const claudeQuery: Partial<Query> = {
    applyFlagSettings: async () => undefined,
  };
  // The spawn --effort flag wins the post-clear resolution.
  const fixture = createFixture(t, {
    claudeQuery,
    persistedOptions: { effort: "max" },
  });
  await fixture.handle({
    type: "apply-flag-settings",
    settings: { effortLevel: null },
    id: "f1",
  });
  const controlApplied = fixture.emittedEvents.find(
    (event) => event.kind === "controlApplied",
  );
  assert.ok(
    controlApplied !== undefined && controlApplied.kind === "controlApplied",
  );
  assert.ok(controlApplied.request.type === "apply-flag-settings");
  assert.equal(controlApplied.request.settings.effortLevel, "max");
});

test("apply-flag-settings rejects an unknown effortLevel; no controlApplied is emitted", async (t) => {
  let numApplyCalls = 0;
  const claudeQuery: Partial<Query> = {
    applyFlagSettings: async () => {
      numApplyCalls += 1;
    },
  };
  const fixture = createFixture(t, { claudeQuery });
  await assert.rejects(
    fixture.handle({
      type: "apply-flag-settings",
      settings: { effortLevel: "superduper" },
      id: "f1",
    } as unknown as ProtocolRequestRecord),
    /invalid effortLevel "superduper"; valid: low, medium, high, xhigh, max/,
  );
  assert.equal(numApplyCalls, 0);
  assert.equal(fixture.emittedEvents.length, 0);
  assert.equal(fixture.persistedOptionsWrites.length, 0);
  // "max" is outside the SDK's Settings type but valid on the wire.
  await fixture.handle({
    type: "apply-flag-settings",
    settings: { effortLevel: "max" },
    id: "f2",
  });
  assert.equal(numApplyCalls, 1);
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["controlApplied"],
  );
});

test("apply-flag-settings effortLevel null stays null when no tier specifies one", async (t) => {
  const claudeQuery: Partial<Query> = {
    applyFlagSettings: async () => undefined,
  };
  // No --effort flag; the fixture's isolated CLAUDE_CONFIG_DIR has no
  // settings, so the cascade yields nothing.
  const fixture = createFixture(t, { claudeQuery });
  await fixture.handle({
    type: "apply-flag-settings",
    settings: { effortLevel: null },
    id: "f1",
  });
  const controlApplied = fixture.emittedEvents.find(
    (event) => event.kind === "controlApplied",
  );
  assert.ok(
    controlApplied !== undefined && controlApplied.kind === "controlApplied",
  );
  assert.ok(controlApplied.request.type === "apply-flag-settings");
  assert.equal(controlApplied.request.settings.effortLevel, null);
});

// --- get-entries -----------------------------------------------------------

/** Meter of the session log's reads from now until the test ends: whole-file
 *  reads (readFileSync of the log) and bytes read through fds opened on it.
 *  The mocks replace the `fs` object's methods; syncBuiltinESMExports makes
 *  the named imports file.ts/entry-stream.ts hold follow. */
function meterLogReads(
  t: TestContext,
  logPath: string,
): () => { wholeFileReads: number; bytes: number } {
  const openSync = t.mock.method(fs, "openSync");
  const readSync = t.mock.method(fs, "readSync");
  const readFileSync = t.mock.method(fs, "readFileSync");
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return () => {
    const logFds = new Set(
      openSync.mock.calls
        .filter((call) => call.arguments[0] === logPath)
        .map((call) => call.result),
    );
    return {
      wholeFileReads: readFileSync.mock.calls.filter(
        (call) => call.arguments[0] === logPath,
      ).length,
      bytes: readSync.mock.calls
        .filter((call) => logFds.has(call.arguments[0]))
        .reduce((total, call) => total + (call.result ?? 0), 0),
    };
  };
}

const lineBytes = (entry: SessionEntry): number =>
  Buffer.byteLength(`${JSON.stringify(entry)}\n`);

// Criterion 1: the startup scan is the follower's one read of the file;
// afterwards requests read the log only at the recorded byte ranges of the
// entries they serve, never the whole file, and a set-context's own append
// reaches the tracker through the follower's incremental read.
test("after the startup scan, requests read only the byte ranges they serve", async (t) => {
  const fixture = createFixture(t);
  const reads = meterLogReads(t, fixture.file);
  const { u1, a1, u2, a2 } = linearSession(fixture);
  const historyBytes = [u1, a1, u2, a2].reduce(
    (total, entry) => total + lineBytes(entry),
    0,
  );
  let expectedBytes = historyBytes;
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  // Identities are served from the index; only "full" payloads and
  // explicit uuid fetches read, and only the ranges they serve.
  await fixture.handle({ type: "get-entries", payload: "uuids", id: "e0" });
  await fixture.handle({ type: "get-context", payload: "uuids", id: "g0" });
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  await fixture.handle({ type: "get-entries", payload: "full", id: "e1" });
  expectedBytes += historyBytes;
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  await fixture.handle({
    type: "get-entries",
    payload: "full",
    since: u2.uuid,
    id: "e2",
  });
  expectedBytes += lineBytes(a2);
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  await fixture.handle({ type: "get-entries", entryIds: [u1.uuid], id: "e3" });
  expectedBytes += lineBytes(u1);
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  await fixture.handle({
    type: "get-context",
    payload: "full",
    at: { entryId: a1.uuid },
    id: "g1",
  });
  expectedBytes += lineBytes(u1) + lineBytes(a1);
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
  await fixture.handle({
    type: "set-context",
    entryIds: [u2.uuid, a2.uuid],
    id: "c1",
  });
  // Validation normalizes against every entry (one read per entry), then the
  // follower reads the appended boundary line.
  expectedBytes += historyBytes + (statSync(fixture.file).size - historyBytes);
  assert.deepEqual(reads(), { wholeFileReads: 0, bytes: expectedBytes });
});

test("get-entries returns every entry verbatim plus the chain-tip leaf", async (t) => {
  const fixture = createFixture(t);
  const { u1, a2 } = linearSession(fixture);
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "e1",
  })) as GetEntriesResponse;
  assert.equal(snapshot.entries!.length, 4);
  assert.deepEqual(snapshot.entries![0], u1);
  assert.deepEqual(snapshot.leaf, { entryId: a2.uuid });
});

test("get-entries --since returns the canonical entries after the cursor; an unknown cursor errors", async (t) => {
  const fixture = createFixture(t);
  const { a1, u2, a2 } = linearSession(fixture);
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    since: a1.uuid,
    id: "e1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot.entries, [u2, a2]);
  assert.deepEqual(snapshot.leaf, { entryId: a2.uuid });
  await assert.rejects(
    fixture.handle({
      type: "get-entries",
      payload: "full",
      since: newEntryId(),
      id: "e2",
    }),
    /unknown entry uuid/,
  );
});

test("get-entries returns an empty snapshot without a session", async (t) => {
  const fixture = createFixture(t, { withSession: false });
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "e1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot, { entryIds: [], entries: [], leaf: null });
});

// --- set-context validation ------------------------------------------------

test("set-context rejects while busy, before any teardown", async (t) => {
  const fixture = createFixture(t);
  const { a2 } = linearSession(fixture);
  const promptEntryId = fixture.eventHub.deliverUserMessage(userMessage());
  fixture.appendEntries([
    {
      ...userEntry({ parentUuid: a2.uuid, sessionId: fixture.sessionId }),
      uuid: promptEntryId,
    },
  ]);
  await assert.rejects(
    fixture.handle({ type: "set-context", entryIds: [newEntryId()], id: "c1" }),
    /requires a quiescent assistant/,
  );
  assert.equal(fixture.teardowns, 0);
});

test("set-context waits at the settled gate for a dequeued prompt's entry, then judges eligibility", async (t) => {
  const fixture = createFixture(t);
  const { a2 } = linearSession(fixture);
  const promptEntryId = fixture.eventHub.deliverUserMessage(userMessage());
  assert.equal(settled(fixture.eventHub.agentState), false);
  const setContextResponse = fixture.handle({
    type: "set-context",
    entryIds: [newEntryId()],
    id: "c1",
  });
  fixture.appendEntries([
    {
      ...userEntry({ parentUuid: a2.uuid, sessionId: fixture.sessionId }),
      uuid: promptEntryId,
    },
  ]);
  await assert.rejects(setContextResponse, /requires a quiescent assistant/);
  assert.equal(fixture.teardowns, 0);
});

test("set-context rejects unknown and duplicate uuid lists", async (t) => {
  const fixture = createFixture(t);
  const { u1 } = linearSession(fixture);
  const strangerId = newEntryId();
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      entryIds: [u1.uuid, strangerId],
      id: "c1",
    }),
    new RegExp(strangerId),
  );
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      entryIds: [u1.uuid, u1.uuid],
      id: "c2",
    }),
    /duplicate/,
  );
  assert.equal(fixture.teardowns, 0);
  assert.equal(fixture.restarts.length, 0);
});

test("set-context errors without a session", async (t) => {
  const fixture = createFixture(t, { withSession: false });
  await assert.rejects(
    fixture.handle({ type: "set-context", entryIds: [newEntryId()], id: "c1" }),
    /no session yet/,
  );
});

// --- set-context boundary mode -----------------------------------------------

test("boundary mode appends boundary+summary, restarts, broadcasts", async (t) => {
  const fixture = createFixture(t);
  const { u2, a2 } = linearSession(fixture);
  const result = (await fixture.handle({
    type: "set-context",
    entryIds: [u2.uuid, a2.uuid],
    summaryText: "earlier we discussed X",
    id: "c1",
  })) as SetContextResponse;

  assert.equal(fixture.teardowns, 1);
  assert.deepEqual(fixture.restarts, [fixture.sessionId]);

  const entries = readSessionEntries(fixture.file);
  assert.equal(entries.length, 6);
  const boundary = entries[4]!;
  const summary = entries[5]!;
  assert.equal(boundary.subtype, "compact_boundary");
  assert.equal(boundary.uuid, result.boundaryEntryId);
  assert.equal(boundary.logicalParentUuid, a2.uuid);
  assert.equal(summary.uuid, result.summaryEntryId);
  const metadata = compactBoundaryOf(boundary);
  // Default anchor "summary": up_to shape.
  assert.equal(metadata.preservedMessages.anchorUuid, result.summaryEntryId);

  // One echo per appended entry, boundary then summary, in file order.
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["sessionAppended", "sessionAppended", "contextChanged"],
  );
  // The effective context (what get-context returns): summary first, then
  // the preserved uuids.
  assert.deepEqual(await contextEntryIds(fixture), [
    result.summaryEntryId,
    u2.uuid,
    a2.uuid,
  ]);
});

test("boundary mode without summary uses the boundary's own uuid as anchor", async (t) => {
  const fixture = createFixture(t);
  const { u2, a2 } = linearSession(fixture);
  const result = (await fixture.handle({
    type: "set-context",
    entryIds: [u2.uuid, a2.uuid],
    id: "c1",
  })) as SetContextResponse;
  assert.equal(result.summaryEntryId, undefined);
  const entries = readSessionEntries(fixture.file);
  assert.equal(entries.length, 5);
  const metadata = compactBoundaryOf(entries[4]!);
  assert.equal(metadata.preservedMessages.anchorUuid, result.boundaryEntryId);
  assert.deepEqual(await contextEntryIds(fixture), [u2.uuid, a2.uuid]);
});

test("boundary mode completes a split tool pair and reports what it added", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId, text: "run it" });
  const call: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: u1.uuid,
    type: "assistant",
    sessionId,
    message: {
      role: "assistant",
      id: "msg_pair",
      content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }],
    },
  };
  const result: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: call.uuid,
    type: "user",
    sessionId,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }],
    },
  };
  fixture.writeEntries([u1, call, result]);
  // The requested uuids split the pair; normalization completes it from the
  // file, so verification sees effective == normalized and succeeds.
  const setResult = (await fixture.handle({
    type: "set-context",
    entryIds: [u1.uuid, call.uuid],
    id: "c1",
  })) as SetContextResponse;
  assert.deepEqual(setResult.completionEntryIds, [result.uuid]);
  const entries = readSessionEntries(fixture.file);
  const metadata = compactBoundaryOf(entries.at(-1)!);
  assert.deepEqual(metadata.preservedMessages.uuids, [
    u1.uuid,
    call.uuid,
    result.uuid,
  ]);
  assert.deepEqual(await contextEntryIds(fixture), [
    u1.uuid,
    call.uuid,
    result.uuid,
  ]);
});

// --- set-context rewind mode ---------------------------------------------------

test("rewind on the active chain appends a no-summary boundary listing the context at the target", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1 } = linearSession(fixture);
  const result = (await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  })) as SetContextResponse;
  assert.equal(result.summaryEntryId, undefined);
  assert.equal(fixture.teardowns, 1);
  assert.deepEqual(fixture.restarts, [fixture.sessionId]);
  const entries = readSessionEntries(fixture.file);
  assert.equal(entries.length, 5);
  const boundary = entries[4]!;
  assert.equal(boundary.uuid, result.boundaryEntryId);
  // The list reproduces the context at a1, so a1 is the branch point.
  assert.equal(boundary.logicalParentUuid, a1.uuid);
  const metadata = compactBoundaryOf(boundary);
  assert.deepEqual(metadata.preservedMessages.uuids, [u1.uuid, a1.uuid]);
  assert.equal(metadata.preservedMessages.anchorUuid, result.boundaryEntryId);
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["sessionAppended", "contextChanged"],
  );
  assert.deepEqual(await contextEntryIds(fixture), [u1.uuid, a1.uuid]);
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "t1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot.leaf, {
    entryId: a1.uuid,
    viaBoundary: result.boundaryEntryId,
  });
});

test("rewind with appended uuids lists the context at the target followed by the append", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId, text: "abandoned" });
  const a2a = assistantEntry({ parentUuid: u2a.uuid, sessionId });
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId, text: "active" });
  const a2b = assistantEntry({ parentUuid: u2b.uuid, sessionId });
  fixture.writeEntries([u1, a1, u2a, a2a, u2b, a2b]);
  const result = (await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    append: [u2a.uuid, a2a.uuid],
    id: "c1",
  })) as SetContextResponse;
  const boundary = readSessionEntries(fixture.file).at(-1)!;
  assert.equal(boundary.uuid, result.boundaryEntryId);
  const metadata = compactBoundaryOf(boundary);
  assert.deepEqual(metadata.preservedMessages.uuids, [
    u1.uuid,
    a1.uuid,
    u2a.uuid,
    a2a.uuid,
  ]);
  // The whole list is a context-tree path ending at a2a.
  assert.equal(boundary.logicalParentUuid, a2a.uuid);
  assert.deepEqual(await contextEntryIds(fixture), [
    u1.uuid,
    a1.uuid,
    u2a.uuid,
    a2a.uuid,
  ]);
});

// The context at an assistant includes the turn_duration rows the loader
// keeps; a rewind lists them verbatim (unlike a hand-written list, which
// normalization would have to complete).
test("rewind lists the system:turn_duration entries in the target's context", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const duration: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: a1.uuid,
    type: "system",
    subtype: "turn_duration",
    sessionId,
    durationMs: 1234,
  };
  const u2 = userEntry({ parentUuid: duration.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  fixture.writeEntries([u1, a1, duration, u2, a2]);
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a2.uuid },
    id: "c1",
  });
  const boundary = readSessionEntries(fixture.file).at(-1)!;
  const metadata = compactBoundaryOf(boundary);
  assert.deepEqual(metadata.preservedMessages.uuids, [
    u1.uuid,
    a1.uuid,
    duration.uuid,
    u2.uuid,
    a2.uuid,
  ]);
  assert.equal(boundary.logicalParentUuid, a2.uuid);
});

test("rewind to an abandoned branch appends a no-summary boundary", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId, text: "abandoned" });
  const a2a = assistantEntry({ parentUuid: u2a.uuid, sessionId });
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId, text: "active" });
  const a2b = assistantEntry({ parentUuid: u2b.uuid, sessionId });
  fixture.writeEntries([u1, a1, u2a, a2a, u2b, a2b]);

  const result = (await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a2a.uuid },
    id: "c1",
  })) as SetContextResponse;
  assert.equal(result.summaryEntryId, undefined);
  assert.deepEqual(fixture.restarts, [sessionId]);
  const entries = readSessionEntries(fixture.file);
  assert.equal(entries.length, 7);
  const metadata = compactBoundaryOf(entries[6]!);
  assert.deepEqual(metadata.preservedMessages.uuids, [
    u1.uuid,
    a1.uuid,
    u2a.uuid,
    a2a.uuid,
  ]);
  assert.equal(metadata.preservedMessages.anchorUuid, result.boundaryEntryId);
  // After the boundary append, the leaf is the tracker's tip — a relinked
  // node, since the chain ends inside the boundary's relink (no post
  // entries).
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "t1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot.leaf, {
    entryId: a2a.uuid,
    viaBoundary: result.boundaryEntryId,
  });
});

// logicalParentUuid is structural: the deepest context-tree occurrence the
// preserved list reproduces, independent of which boundary is current.
test("boundaries written after a rewind take structural logicalParentUuids", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId, text: "abandoned" });
  const a2a = assistantEntry({ parentUuid: u2a.uuid, sessionId });
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId, text: "active" });
  const a2b = assistantEntry({ parentUuid: u2b.uuid, sessionId });
  fixture.writeEntries([u1, a1, u2a, a2a, u2b, a2b]);
  const lastBoundary = () => readSessionEntries(fixture.file).at(-1)!;
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  assert.equal(lastBoundary().logicalParentUuid, a1.uuid);
  // An explicit list equal to the rewound context: still a1.
  await fixture.handle({
    type: "set-context",
    entryIds: [u1.uuid, a1.uuid],
    id: "c2",
  });
  assert.equal(lastBoundary().logicalParentUuid, a1.uuid);
  // The abandoned branch's raw chain, unrelated to the current boundary.
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a2a.uuid },
    id: "c3",
  });
  assert.equal(lastBoundary().logicalParentUuid, a2a.uuid);
  // A list no context-tree path reproduces starts a new root.
  await fixture.handle({ type: "set-context", entryIds: [a2b.uuid], id: "c4" });
  assert.equal(lastBoundary().logicalParentUuid, null);
});

// --- get-context ---------------------------------------------------------------

// The context is served from the tracker's context tree, so a branch-switch
// rewind (whose boundary the SDK's own getSessionMessages misreads —
// FINDINGS.md P9 a/b) is served correctly.
test("get-context after a branch-switch rewind lists the rewound branch", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2a = userEntry({ parentUuid: a1.uuid, sessionId, text: "abandoned" });
  const a2a = assistantEntry({ parentUuid: u2a.uuid, sessionId });
  const u2b = userEntry({ parentUuid: a1.uuid, sessionId, text: "active" });
  const a2b = assistantEntry({ parentUuid: u2b.uuid, sessionId });
  fixture.writeEntries([u1, a1, u2a, a2a, u2b, a2b]);
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a2a.uuid },
    id: "c1",
  });
  assert.deepEqual(await contextEntryIds(fixture), [
    u1.uuid,
    a1.uuid,
    u2a.uuid,
    a2a.uuid,
  ]);
});

test("get-context follows the next transcript write past a boundary", async (t) => {
  const fixture = createFixture(t);
  const { u2, a2 } = linearSession(fixture);
  await fixture.handle({
    type: "set-context",
    entryIds: [u2.uuid, a2.uuid],
    id: "c1",
  });
  const u3 = userEntry({
    parentUuid: a2.uuid,
    sessionId: fixture.sessionId,
    text: "post-boundary turn",
  });
  fixture.appendEntries([u3]);
  assert.deepEqual(await contextEntryIds(fixture), [u2.uuid, a2.uuid, u3.uuid]);
});

// Restart independence: a daemon that starts on a file already holding a
// boundary serves the same context as the daemon that wrote it.
test("get-context after a restart honors a boundary preserving an older prefix", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  fixture.writeEntries([
    u1,
    a1,
    u2,
    a2,
    boundaryEntry({ sessionId, preservedUuids: [u1.uuid, a1.uuid] }),
  ]);
  assert.deepEqual(await contextEntryIds(fixture), [u1.uuid, a1.uuid]);
});

test("get-context after a restart includes turns written after the boundary", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  const u2 = userEntry({
    parentUuid: a1.uuid,
    sessionId,
    text: "post-boundary turn",
  });
  fixture.writeEntries([u1, a1, boundary, u2]);
  assert.deepEqual(await contextEntryIds(fixture), [u1.uuid, a1.uuid, u2.uuid]);
});

test("get-context default equals the context at the get-entries leaf", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1 } = linearSession(fixture);
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "t1",
  })) as GetEntriesResponse;
  assert.notEqual(snapshot.leaf, null);
  assert.deepEqual(await contextEntryIds(fixture), [u1.uuid, a1.uuid]);
  assert.deepEqual(await contextEntryIds(fixture, snapshot.leaf!), [
    u1.uuid,
    a1.uuid,
  ]);
});

test("get-context --at serves a raw occurrence and a relinked one", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1, u2, a2 } = linearSession(fixture);
  const boundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  fixture.appendEntries([boundary]);
  assert.deepEqual(await contextEntryIds(fixture, { entryId: a2.uuid }), [
    u1.uuid,
    a1.uuid,
    u2.uuid,
    a2.uuid,
  ]);
  assert.deepEqual(
    await contextEntryIds(fixture, {
      entryId: a1.uuid,
      viaBoundary: boundary.uuid,
    }),
    [u1.uuid, a1.uuid],
  );
});

test("get-context --at rejects an occurrence absent from the context tree", async (t) => {
  const fixture = createFixture(t);
  const { a1 } = linearSession(fixture);
  await assert.rejects(
    fixture.handle({
      type: "get-context",
      payload: "full",
      at: { entryId: a1.uuid, viaBoundary: newEntryId() },
      id: "g1",
    }),
    /not a context-tree occurrence/,
  );
  await assert.rejects(
    fixture.handle({
      type: "get-context",
      payload: "full",
      at: { entryId: newEntryId() },
      id: "g2",
    }),
    /not a context-tree occurrence/,
  );
});

// Every entry on the context path is returned verbatim, including the
// kinds the stream fold ignores (isMeta prompts, system entries).
test("get-context returns isMeta and system entries verbatim", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const duration: SessionEntry & { uuid: EntryId } = {
    uuid: newEntryId(),
    parentUuid: a1.uuid,
    type: "system",
    subtype: "turn_duration",
    sessionId,
    durationMs: 1234,
  };
  const meta = {
    ...userEntry({ parentUuid: duration.uuid, sessionId, text: "<meta>" }),
    isMeta: true,
  };
  fixture.writeEntries([u1, a1, duration, meta]);
  const slice = (await fixture.handle({
    type: "get-context",
    payload: "full",
    id: "g1",
  })) as GetContextResponse;
  assert.deepEqual(slice.entries, [u1, a1, duration, meta]);
});

// Re-persisted copies (a legal file shape; see cli-history-repersistence
// FINDINGS) are first-wins duplicates for the tree.
test("rewind in a file with re-persisted copies lists the first occurrences' context", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  fixture.writeEntries([u1, a1, u2, a2, u1, a1]);
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  const metadata = compactBoundaryOf(readSessionEntries(fixture.file).at(-1)!);
  assert.deepEqual(metadata.preservedMessages.uuids, [u1.uuid, a1.uuid]);
  assert.deepEqual(fixture.restarts, [fixture.sessionId]);
});

test("rewind to a member of a boundary's preserved uuids resurrects the summarized region", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const a1 = assistantEntry({ parentUuid: u1.uuid, sessionId });
  const u2 = userEntry({ parentUuid: a1.uuid, sessionId });
  const a2 = assistantEntry({ parentUuid: u2.uuid, sessionId });
  const summaryEntryId = newEntryId();
  const boundary = boundaryEntry({
    sessionId,
    preservedUuids: [u2.uuid, a2.uuid],
    anchorUuid: summaryEntryId,
    logicalParentUuid: a1.uuid,
  });
  const summary = summaryEntry({
    parentUuid: boundary.uuid,
    sessionId,
    uuid: summaryEntryId,
  });
  fixture.writeEntries([u1, a1, u2, a2, boundary, summary]);

  // Bare a2 names its raw occurrence, whose context is u1..a2 — not the
  // boundary's [summary, u2, a2] view (that is a2@boundary).
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a2.uuid },
    id: "c1",
  });
  const entries = readSessionEntries(fixture.file);
  assert.equal(entries.length, 7);
  const metadata = compactBoundaryOf(entries[6]!);
  assert.deepEqual(metadata.preservedMessages.uuids, [
    u1.uuid,
    a1.uuid,
    u2.uuid,
    a2.uuid,
  ]);
});

test("rewind accepts any context-tree occurrence; an absent one is rejected before teardown", async (t) => {
  const fixture = createFixture(t);
  const sessionId = fixture.sessionId;
  const u1 = userEntry({ sessionId });
  const thinking = assistantEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_shared",
  });
  const text = assistantEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: "msg_shared",
  });
  fixture.writeEntries([u1, thinking, text]);

  await assert.rejects(
    fixture.handle({
      type: "set-context",
      rewindTo: { entryId: newEntryId() },
      id: "c1",
    }),
    /not a context-tree occurrence/,
  );
  assert.equal(fixture.teardowns, 0);
  const listOf = (): EntryId[] =>
    compactBoundaryOf(readSessionEntries(fixture.file).at(-1)!)
      .preservedMessages.uuids;
  // A user target: the context ends in that user entry.
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: u1.uuid },
    id: "c2",
  });
  assert.deepEqual(listOf(), [u1.uuid]);
  // A mid-message sibling: the list is cut there like an explicit list.
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: thinking.uuid },
    id: "c3",
  });
  assert.deepEqual(listOf(), [u1.uuid, thinking.uuid]);
});

// --- gate and restart-failure behavior -----------------------------------------

test("while a context change is in flight, Query-bound requests error and reads wait", async (t) => {
  let releaseTeardown!: () => void;
  const teardownGate = new Promise<void>((resolve) => {
    releaseTeardown = resolve;
  });
  const fixture = createFixture(t, { teardownQuery: () => teardownGate });
  const { a1 } = linearSession(fixture);
  const setContextResponse = fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.teardowns, 1);

  await assert.rejects(
    fixture.handle({ type: "interrupt", id: "i1" }),
    /context change in progress/,
  );
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      rewindTo: { entryId: a1.uuid },
      id: "c2",
    }),
    /context change in progress/,
  );
  let entriesResolved = false;
  const getEntriesResponse = fixture
    .handle({ type: "get-entries", payload: "full", id: "e1" })
    .then((response) => {
      entriesResolved = true;
      return response;
    });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(entriesResolved, false); // reads wait for the gate

  releaseTeardown();
  await setContextResponse;
  assert.equal(
    ((await getEntriesResponse) as GetEntriesResponse).entries!.length,
    5,
  );
});

test("set-context drains in-flight Query operations before teardown", async (t) => {
  let resolveInterrupt!: () => void;
  const claudeQuery: Partial<Query> = {
    interrupt: () =>
      new Promise((resolve) => {
        resolveInterrupt = () => resolve(undefined);
      }),
  };
  const fixture = createFixture(t, { claudeQuery });
  const { a1 } = linearSession(fixture);
  const interruptResponse = fixture.handle({ type: "interrupt", id: "i1" });
  await new Promise((resolve) => setImmediate(resolve));
  const setContextResponse = fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.teardowns, 0); // still draining the interrupt
  resolveInterrupt();
  await interruptResponse;
  await setContextResponse;
  assert.equal(fixture.teardowns, 1);
});

test("restart failure leaves the daemon query-unavailable until a set-context succeeds", async (t) => {
  let failRestart = true;
  const fixture = createFixture(t, {
    restartQuery: () =>
      failRestart
        ? Promise.reject(new Error("spawn failed"))
        : Promise.resolve(),
  });
  const { u2, a2, a1 } = linearSession(fixture);
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      entryIds: [u2.uuid, a2.uuid],
      id: "c1",
    }),
    /query restart failed/,
  );
  // The boundary is durable, and watchers were told even though the restart
  // failed.
  assert.equal(readSessionEntries(fixture.file).length, 5);
  assert.deepEqual(
    fixture.emittedEvents.map((event) => event.kind),
    ["sessionAppended", "contextChanged"],
  );
  // Query-bound requests error; file reads keep working.
  await assert.rejects(
    fixture.handle({ type: "interrupt", id: "i1" }),
    /query restart failed; retry set-context/,
  );
  await assert.rejects(
    fixture.handle({ type: "prompt", content: "hi", id: "q1" }),
    /query restart failed; retry set-context/,
  );
  assert.equal(
    (
      (await fixture.handle({
        type: "get-entries",
        payload: "full",
        id: "e1",
      })) as GetEntriesResponse
    ).entries!.length,
    5,
  );
  // A subsequent set-context reconstructs the Query.
  failRestart = false;
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c2",
  });
  await fixture.handle({ type: "prompt", content: "hi", id: "q2" });
  assert.equal(fixture.pushedMessages.length, 1);
});

test("a later boundary listing the full chain restores the rewound-away tail", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1, u2, a2 } = linearSession(fixture);
  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  });
  await fixture.handle({
    type: "set-context",
    entryIds: [u1.uuid, a1.uuid, u2.uuid, a2.uuid],
    id: "c2",
  });
  assert.deepEqual(await contextEntryIds(fixture), [
    u1.uuid,
    a1.uuid,
    u2.uuid,
    a2.uuid,
  ]);
});

// The contextChanged.leaf invariant: the event carries exactly the leaf a
// post-change get-entries reports (the empty and viaBoundary paths are
// pinned in their own tests below).
test("contextChanged.leaf equals the post-change get-entries leaf (explicit list and rewind)", async (t) => {
  const lastContextChanged = (fixture: Fixture) =>
    fixture.emittedEvents.findLast(
      (event): event is Extract<AgentEvent, { kind: "contextChanged" }> =>
        event.kind === "contextChanged",
    )!;

  const appendFixture = createFixture(t);
  const { u2, a2 } = linearSession(appendFixture);
  await appendFixture.handle({
    type: "set-context",
    entryIds: [u2.uuid, a2.uuid],
    id: "c1",
  });
  const appendSnapshot = (await appendFixture.handle({
    type: "get-entries",
    payload: "full",
    id: "g1",
  })) as GetEntriesResponse;
  const appendEvent = lastContextChanged(appendFixture);
  assert.notEqual(appendEvent.leaf, null);
  assert.notEqual(appendEvent.leaf!.viaBoundary, undefined);
  assert.deepEqual(appendEvent.leaf, appendSnapshot.leaf);

  const rewindFixture = createFixture(t);
  const { a1 } = linearSession(rewindFixture);
  const rewindResult = (await rewindFixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid },
    id: "c1",
  })) as SetContextResponse;
  const rewindSnapshot = (await rewindFixture.handle({
    type: "get-entries",
    payload: "full",
    id: "g1",
  })) as GetEntriesResponse;
  const rewindEvent = lastContextChanged(rewindFixture);
  assert.deepEqual(rewindEvent.leaf, {
    entryId: a1.uuid,
    viaBoundary: rewindResult.boundaryEntryId,
  });
  assert.deepEqual(rewindEvent.leaf, rewindSnapshot.leaf);
});

// --- occurrence-aware rewind (rewindTo.viaBoundary) --------------------------

test("viaBoundary rewind to a preserved member lists that occurrence's context", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1 } = linearSession(fixture);
  const boundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  fixture.appendEntries([boundary]);

  const result = (await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid, viaBoundary: boundary.uuid },
    id: "c1",
  })) as SetContextResponse;
  assert.deepEqual(fixture.restarts, [fixture.sessionId]);
  const appendedBoundary = readSessionEntries(fixture.file).at(-1)!;
  assert.equal(appendedBoundary.uuid, result.boundaryEntryId);
  assert.deepEqual(
    compactBoundaryOf(appendedBoundary).preservedMessages.uuids,
    [u1.uuid, a1.uuid],
  );
  // The branch point is the bare uuid even though the list was taken from
  // the relinked occurrence.
  assert.equal(appendedBoundary.logicalParentUuid, a1.uuid);
  const event = fixture.emittedEvents.findLast(
    (candidate): candidate is Extract<AgentEvent, { kind: "contextChanged" }> =>
      candidate.kind === "contextChanged",
  )!;
  assert.deepEqual(event.leaf, {
    entryId: a1.uuid,
    viaBoundary: appendedBoundary.uuid,
  });
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "g1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot.leaf, event.leaf);
});

test("viaBoundary rewind into a superseded boundary's chain appends a prefix boundary", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1, u2, a2 } = linearSession(fixture);
  const firstBoundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  const secondBoundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u2.uuid, a2.uuid],
  });
  // Stacked boundaries: the second wins entirely, abandoning the first's
  // chain (P3 m5; see file comment) — a pick inside the first cannot
  // resume, so it appends.
  fixture.appendEntries([firstBoundary, secondBoundary]);

  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid, viaBoundary: firstBoundary.uuid },
    id: "c1",
  });
  const entries = readSessionEntries(fixture.file);
  const appendedBoundary = entries.at(-1)!;
  assert.equal(appendedBoundary.subtype, "compact_boundary");
  assert.deepEqual(
    compactBoundaryOf(appendedBoundary).preservedMessages.uuids,
    [u1.uuid, a1.uuid],
  );
  const event = fixture.emittedEvents.findLast(
    (candidate): candidate is Extract<AgentEvent, { kind: "contextChanged" }> =>
      candidate.kind === "contextChanged",
  )!;
  assert.deepEqual(event.leaf, {
    entryId: a1.uuid,
    viaBoundary: appendedBoundary.uuid,
  });
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "g1",
  })) as GetEntriesResponse;
  assert.deepEqual(snapshot.leaf, event.leaf);
});

test("viaBoundary rewind ignores post-block turns before the next boundary", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1 } = linearSession(fixture);
  const firstBoundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u1.uuid, a1.uuid],
  });
  // Turns on the first boundary's installed chain, before the second
  // boundary supersedes it: the truncate-at-next-boundary file slice keeps
  // them, the cut at the target discards them.
  const p1 = userEntry({
    parentUuid: a1.uuid,
    sessionId: fixture.sessionId,
    text: "post-block turn",
  });
  const p2 = assistantEntry({
    parentUuid: p1.uuid,
    sessionId: fixture.sessionId,
  });
  const secondBoundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [p1.uuid, p2.uuid],
  });
  fixture.appendEntries([firstBoundary, p1, p2, secondBoundary]);

  await fixture.handle({
    type: "set-context",
    rewindTo: { entryId: a1.uuid, viaBoundary: firstBoundary.uuid },
    id: "c1",
  });
  const appendedBoundary = readSessionEntries(fixture.file).at(-1)!;
  assert.equal(appendedBoundary.subtype, "compact_boundary");
  assert.deepEqual(
    compactBoundaryOf(appendedBoundary).preservedMessages.uuids,
    [u1.uuid, a1.uuid],
  );
});

test("viaBoundary rewind rejects an occurrence absent from the context tree", async (t) => {
  const fixture = createFixture(t);
  const { u1, a1, u2, a2 } = linearSession(fixture);
  const boundary = boundaryEntry({
    sessionId: fixture.sessionId,
    preservedUuids: [u2.uuid, a2.uuid],
  });
  fixture.appendEntries([boundary]);
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      rewindTo: { entryId: a2.uuid, viaBoundary: u1.uuid },
      id: "c1",
    }),
    /not a context-tree occurrence/,
  );
  await assert.rejects(
    fixture.handle({
      type: "set-context",
      // a1 is in the file but not in this boundary's preserved list.
      rewindTo: { entryId: a1.uuid, viaBoundary: boundary.uuid },
      id: "c2",
    }),
    /not a context-tree occurrence/,
  );
  assert.equal(fixture.teardowns, 0);
});

// --- empty context (uuids: []) ----------------------------------------------

test("empty-uuids set-context appends a keep-nothing boundary; contextChanged carries leaf null", async (t) => {
  const fixture = createFixture(t);
  linearSession(fixture);
  await fixture.handle({ type: "set-context", entryIds: [], id: "c1" });
  const appendedBoundary = readSessionEntries(fixture.file).at(-1)!;
  assert.equal(appendedBoundary.subtype, "compact_boundary");
  assert.deepEqual(
    compactBoundaryOf(appendedBoundary).preservedMessages.uuids,
    [],
  );
  const event = fixture.emittedEvents.findLast(
    (candidate): candidate is Extract<AgentEvent, { kind: "contextChanged" }> =>
      candidate.kind === "contextChanged",
  )!;
  assert.equal(event.leaf, null);
  const snapshot = (await fixture.handle({
    type: "get-entries",
    payload: "full",
    id: "g1",
  })) as GetEntriesResponse;
  assert.equal(snapshot.leaf, null);
  // A null leaf has no context.
  assert.deepEqual(await contextEntryIds(fixture), []);
});
