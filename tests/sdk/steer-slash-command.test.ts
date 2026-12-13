// SDK expectation: how the CLI treats slash commands pushed while a turn
// runs (docs/claude-agent-sdk.md, "Slash commands are turns of their own").
// A prompt whose string content, or any text block of whose block-form
// content, starts with `/` is a command — built-in, custom, or unknown
// alike — and is never steered and never merged: it waits in the queue
// and runs as its own turn after the running turn's result, expanded into
// the `<command-name>` form in place (a built-in may expand to its alias:
// `/cost` → `/usage`; other blocks of a block-form prompt stay; an unknown
// one is forwarded to the model as plain text). A text that merely
// mentions a `/command` is an ordinary prompt, steered verbatim as a
// queued_command attachment (unexpanded — so the TUI renders an
// attachment as plain prompt text, transcript.ts entryUserViews). This is
// the predicate the queue model mirrors (queue-model.ts, isSlashCommand);
// a `later` command and a command between two texts in one bucket pin
// its placement. LIVE: one haiku session, ~12 calls.

import type { UUID } from "node:crypto";
import {
  newEntryId,
  asSessionId,
  type EntryId,
  type SessionId,
  asEntryId,
} from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  queuedCommandPrompt,
  queuedCommandSourceEntryId,
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { inputChannel } from "./stamped-input.ts";
import type {
  CommandLifecycleFrame,
  SdkFrame,
} from "../../src/core/protocol/index.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SLEEP_TURN =
  "Run `sleep 4` as a Bash tool call, then reply with the single word DONE.";
const TEXT_TURN =
  "Write the numbers 1 through 60 in words, separated by commas, nothing else.";
const COMMAND = "/cost";
const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
/** A CLI that never closes a lifecycle would hang the probe; a quiet
 *  stream this long ends the session so the assertions report instead. */
const INACTIVITY_MS = 60_000;

function userMessage(
  content: SDKUserMessage["message"]["content"],
  entryId: EntryId,
  placement: Pick<SDKUserMessage, "priority"> = {},
): SDKUserMessage {
  return {
    type: "user",
    uuid: entryId,
    message: { role: "user", content },
    parent_tool_use_id: null,
    ...placement,
  };
}

function hasToolUse(frame: SdkFrame): boolean {
  return (
    frame.type === "assistant" &&
    frame.message.content.some((block) => block.type === "tool_use")
  );
}

interface PromptIds {
  sleepTurn: EntryId;
  /** Pushed in the sleep turn's steer window. */
  steer: EntryId;
  customSteer: EntryId;
  embeddedSteer: EntryId;
  unknownSteer: EntryId;
  blockSteer: EntryId;
  /** `[image, text "/cost"]` — clauctl's `--image` prompt shape. */
  imageBlockSteer: EntryId;
  /** `[text "hello", text "/cost"]` — the command not in the first block. */
  textTextBlockSteer: EntryId;
  laterSteer: EntryId;
  /** Pushed at the sleep turn's result. */
  turn: EntryId;
  customTurn: EntryId;
  textTurn: EntryId;
  /** Pushed into a text-only turn: text, command, text. */
  split: [EntryId, EntryId, EntryId];
}

interface Capture {
  entries: SessionEntry[];
  promptIds: PromptIds;
  /** The query stream in order. */
  frames: SdkFrame[];
  /** Lifecycle states per uuid, in stream order. */
  lifecycles: Map<EntryId, CommandLifecycleFrame["state"][]>;
}

/** A sleep turn; at its tool call, a built-in command, a custom command,
 *  a text mentioning a command, an unknown command, a block-form command
 *  and a `later` command are pushed (the steer window); once the sleep
 *  turn's result arrives, both commands again as turns. Then a text-only
 *  turn, into which text, `/cost`, text are pushed as one bucket. */
async function runSession(): Promise<Capture> {
  assertVersions();
  const configDir = makeConfigDir("steer-slash-command");
  mkdirSync(join(configDir, "commands"));
  writeFileSync(
    join(configDir, "commands", "hello.md"),
    "Reply with the single word HELLO_EXPANDED.\n",
  );
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const promptIds: PromptIds = {
    sleepTurn: newEntryId(),
    steer: newEntryId(),
    customSteer: newEntryId(),
    embeddedSteer: newEntryId(),
    unknownSteer: newEntryId(),
    blockSteer: newEntryId(),
    imageBlockSteer: newEntryId(),
    textTextBlockSteer: newEntryId(),
    laterSteer: newEntryId(),
    turn: newEntryId(),
    customTurn: newEntryId(),
    textTurn: newEntryId(),
    split: [newEntryId(), newEntryId(), newEntryId()],
  };
  const lifecycles = new Map<EntryId, CommandLifecycleFrame["state"][]>();
  /** True once every uuid has a terminal lifecycle state. */
  const allClosed = (entryIds: EntryId[]): boolean =>
    entryIds.every((entryId) => {
      const last = lifecycles.get(entryId)?.at(-1);
      return last === "completed" || last === "cancelled";
    });
  const channel = inputChannel();
  const liveQuery = query({
    prompt: channel.input,
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      allowedTools: ["Bash(sleep:*)"],
      permissionMode: "dontAsk",
      includePartialMessages: true,
    },
  });
  const steps: {
    trigger: (frame: SdkFrame) => boolean;
    run: () => void;
  }[] = [
    {
      trigger: hasToolUse,
      run: () => {
        channel.push(userMessage(COMMAND, promptIds.steer));
        channel.push(userMessage("/hello", promptIds.customSteer));
        channel.push(
          userMessage("Also run /cost please.", promptIds.embeddedSteer),
        );
        channel.push(userMessage("/nonexistent", promptIds.unknownSteer));
        channel.push(
          userMessage([{ type: "text", text: COMMAND }], promptIds.blockSteer),
        );
        channel.push(
          userMessage(
            [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: ONE_PIXEL_PNG,
                },
              },
              { type: "text", text: COMMAND },
            ],
            promptIds.imageBlockSteer,
          ),
        );
        channel.push(
          userMessage(
            [
              { type: "text", text: "hello" },
              { type: "text", text: COMMAND },
            ],
            promptIds.textTextBlockSteer,
          ),
        );
        channel.push(
          userMessage(COMMAND, promptIds.laterSteer, { priority: "later" }),
        );
      },
    },
    {
      trigger: (frame) => frame.type === "result",
      run: () => {
        channel.push(userMessage(COMMAND, promptIds.turn));
        channel.push(userMessage("/hello", promptIds.customTurn));
      },
    },
    {
      trigger: () =>
        allClosed([
          promptIds.steer,
          promptIds.customSteer,
          promptIds.unknownSteer,
          promptIds.blockSteer,
          promptIds.imageBlockSteer,
          promptIds.textTextBlockSteer,
          promptIds.laterSteer,
          promptIds.turn,
          promptIds.customTurn,
        ]),
      run: () => channel.push(userMessage(TEXT_TURN, promptIds.textTurn)),
    },
    {
      trigger: (frame) => frame.type === "stream_event",
      run: () => {
        channel.push(userMessage("Reply ALPHA.", promptIds.split[0]));
        channel.push(userMessage(COMMAND, promptIds.split[1]));
        channel.push(userMessage("Reply BETA.", promptIds.split[2]));
      },
    },
    {
      trigger: () => allClosed([promptIds.split[1], promptIds.split[2]]),
      run: () => channel.end(),
    },
  ];
  const frames: SdkFrame[] = [];
  let sessionId: SessionId | undefined;
  let inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
  channel.push(userMessage(SLEEP_TURN, promptIds.sleepTurn));
  try {
    for await (const frame of liveQuery) {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => channel.end(), INACTIVITY_MS);
      frames.push(frame);
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId = asSessionId(frame.session_id);
      }
      if (frame.type === "command_lifecycle") {
        const promptId = asEntryId(frame.command_uuid);
        const states = lifecycles.get(promptId) ?? [];
        states.push(frame.state);
        lifecycles.set(promptId, states);
      }
      if (steps[0]?.trigger(frame)) steps.shift()?.run();
    }
  } finally {
    clearTimeout(inactivity);
    liveQuery.close();
  }
  assert.ok(sessionId, "no system/init");
  const filePath = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(filePath);
  rmSync(cwd, { recursive: true, force: true });
  writeFileSync(
    join(configDir, "query-events.jsonl"),
    frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n",
  );
  copyFileSync(filePath, join(configDir, "session.jsonl"));
  return { entries, promptIds, frames, lifecycles };
}

const capture = runSession();

/** Each result frame's consumed prompt uuids, in stream order. */
function resultEntryIdLists(frames: SdkFrame[]): (string[] | undefined)[] {
  return frames.flatMap((frame) =>
    frame.type === "result" ? [frame.user_message_uuids] : [],
  );
}

function userEntryContent(entries: SessionEntry[], entryId: EntryId): unknown {
  const entry = entries.find(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
  return (entry?.message as { content?: unknown } | undefined)?.content;
}

function userEntryText(
  entries: SessionEntry[],
  entryId: EntryId,
): string | undefined {
  const content = userEntryContent(entries, entryId);
  return typeof content === "string" ? content : undefined;
}

/** The entry's content as block types, text blocks replaced by their
 *  text — undefined for string content. */
function userEntryBlocks(
  entries: SessionEntry[],
  entryId: EntryId,
): string[] | undefined {
  const content = userEntryContent(entries, entryId);
  return Array.isArray(content)
    ? (content as { type: string; text?: string }[]).map((block) =>
        block.type === "text" ? (block.text ?? "") : `<${block.type}>`,
      )
    : undefined;
}

function userEntryIndex(entries: SessionEntry[], entryId: EntryId): number {
  return entries.findIndex(
    (candidate) => candidate.uuid === entryId && candidate.type === "user",
  );
}

/** Every queued_command attachment's prompt by source uuid, block-form
 *  prompts included (`queuedCommandSourceEntryId` reads string prompts only). */
function queuedCommandPrompts(entries: SessionEntry[]): Map<EntryId, unknown> {
  const prompts = new Map<EntryId, unknown>();
  for (const entry of entries) {
    const attachment = entry.attachment as
      { type?: unknown; prompt?: unknown; source_uuid?: unknown } | undefined;
    if (
      entry.type === "attachment" &&
      attachment?.type === "queued_command" &&
      typeof attachment.source_uuid === "string"
    ) {
      prompts.set(asEntryId(attachment.source_uuid as UUID), attachment.prompt);
    }
  }
  return prompts;
}

function localCommandOutputs(entries: SessionEntry[]): string[] {
  return entries.flatMap((entry) =>
    entry.type === "system" &&
    entry.subtype === "local_command" &&
    typeof entry.content === "string"
      ? [entry.content]
      : [],
  );
}

test("a text mentioning a /command is steered verbatim: one attachment, unexpanded, no user entry", async () => {
  const { entries, promptIds, lifecycles } = await capture;
  console.log(`lifecycles: ${JSON.stringify([...lifecycles])}`);
  assert.deepEqual(
    [...queuedCommandPrompts(entries).keys()],
    [promptIds.embeddedSteer],
  );
  const attachment = entries.find(
    (entry) => queuedCommandSourceEntryId(entry) === promptIds.embeddedSteer,
  );
  assert.equal(queuedCommandPrompt(attachment!), "Also run /cost please.");
  assert.equal(userEntryText(entries, promptIds.embeddedSteer), undefined);
});

test("a /command in a text block is a command whatever precedes it: its own turn, expanded in place, other blocks kept", async () => {
  const { entries, promptIds } = await capture;
  const expanded = /^<command-name>\/usage<\/command-name>/u;
  for (const entryId of [
    promptIds.blockSteer,
    promptIds.imageBlockSteer,
    promptIds.textTextBlockSteer,
  ]) {
    assert.equal(queuedCommandPrompts(entries).has(entryId), false, entryId);
  }
  const blocksOf = (entryId: EntryId): string[] => {
    const blocks = userEntryBlocks(entries, entryId);
    assert.ok(blocks !== undefined, `no block-form user entry for ${entryId}`);
    return blocks;
  };
  // A lone text block is written as string content.
  assert.match(userEntryText(entries, promptIds.blockSteer) ?? "", expanded);
  const [image, afterImage] = blocksOf(promptIds.imageBlockSteer);
  assert.equal(image, "<image>");
  assert.match(afterImage ?? "", expanded);
  const [hello, afterText] = blocksOf(promptIds.textTextBlockSteer);
  assert.equal(hello, "hello");
  assert.match(afterText ?? "", expanded);
});

test("a /command pushed in the steer window is not steered: it runs as its own expanded turn after the result", async () => {
  const { entries, promptIds } = await capture;
  const attachmentAt = entries.findIndex(
    (entry) => queuedCommandSourceEntryId(entry) === promptIds.embeddedSteer,
  );
  for (const [entryId, expanded] of [
    [promptIds.steer, /<command-name>\/usage<\/command-name>/u],
    [promptIds.customSteer, /<command-name>\/hello<\/command-name>/u],
  ] as const) {
    const text = userEntryText(entries, entryId);
    assert.ok(text !== undefined, `no user entry for ${entryId}`);
    assert.match(text, expanded);
    assert.ok(userEntryIndex(entries, entryId) > attachmentAt, "ran mid-turn");
  }
});

test("queued /commands are not merged: each keeps its own entry, and each turn expands", async () => {
  const { entries, promptIds } = await capture;
  // A merged run would leave only its last member's uuid in the file.
  for (const entryId of [
    promptIds.steer,
    promptIds.customSteer,
    promptIds.turn,
    promptIds.customTurn,
  ]) {
    assert.notEqual(userEntryIndex(entries, entryId), -1, entryId);
  }
  assert.match(
    userEntryText(entries, promptIds.turn)!,
    /<command-name>\/usage<\/command-name>/u,
  );
  assert.match(
    userEntryText(entries, promptIds.customTurn)!,
    /<command-name>\/hello<\/command-name>/u,
  );
});

test("an unknown /name is a command too: not steered, its own run, forwarded to the model as plain text", async () => {
  const { entries, promptIds, lifecycles } = await capture;
  assert.deepEqual(lifecycles.get(promptIds.unknownSteer), [
    "queued",
    "started",
    "completed",
  ]);
  assert.equal(
    queuedCommandPrompts(entries).has(promptIds.unknownSteer),
    false,
  );
  assert.equal(userEntryText(entries, promptIds.unknownSteer), "/nonexistent");
  assert.equal(
    localCommandOutputs(entries).some((output) =>
      output.includes("Unknown command"),
    ),
    false,
  );
});

test("a `later` command runs expanded after the default-priority turns pushed after it", async () => {
  const { entries, promptIds } = await capture;
  assert.match(
    userEntryText(entries, promptIds.laterSteer) ?? "",
    /<command-name>\/usage<\/command-name>/u,
  );
  assert.ok(
    userEntryIndex(entries, promptIds.laterSteer) >
      Math.max(
        userEntryIndex(entries, promptIds.turn),
        userEntryIndex(entries, promptIds.customTurn),
      ),
  );
});

test("results list the folded-in steer with its turn and every command as a turn of its own", async () => {
  const { frames, promptIds } = await capture;
  assert.deepEqual(resultEntryIdLists(frames), [
    [promptIds.sleepTurn, promptIds.embeddedSteer],
    [promptIds.steer],
    [promptIds.customSteer],
    [promptIds.unknownSteer],
    [promptIds.blockSteer],
    [promptIds.imageBlockSteer],
    [promptIds.textTextBlockSteer],
    [promptIds.turn],
    [promptIds.customTurn],
    [promptIds.laterSteer],
    [promptIds.textTurn],
    ...promptIds.split.map((entryId) => [entryId]),
  ]);
});

test("a /command between two texts in one bucket splits it into three runs", async () => {
  const { entries, promptIds } = await capture;
  const [firstId, commandId, secondId] = promptIds.split;
  assert.equal(userEntryText(entries, firstId), "Reply ALPHA.");
  assert.match(
    userEntryText(entries, commandId) ?? "",
    /<command-name>\/usage<\/command-name>/u,
  );
  assert.equal(userEntryText(entries, secondId), "Reply BETA.");
  assert.ok(
    userEntryIndex(entries, firstId) < userEntryIndex(entries, commandId) &&
      userEntryIndex(entries, commandId) < userEntryIndex(entries, secondId),
  );
});
