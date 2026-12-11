// P3 of docs/derisk/api-context-view/README.md and the Verification table
// of docs/specs/api-messages.md: how the CLI renders persisted entries into
// the /v1/messages body. Each test writes a synthetic session (a prompt, an
// assistant reply, then the fixture's entries; text fields carry a nonce),
// resumes it against the answering shim, and inspects the one request
// carrying the probe prompt. Every capture is also compared against the
// conversion (criterion 2) and the context tree against the loader oracle
// (criterion 1). Nothing is forwarded. LIVE: one CLI process
// per capture, ~25 captures.
//
// Role convention in test names: "SR user block" = a
// `<system-reminder>`-wrapped text block inside the user message that
// carries the new prompt; "system" = a `role: "system"` message
// (mid-conversation system).

import { newEntryId, type EntryId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type {
  AskUserQuestionInput,
  ToolInputSchemas,
} from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import { leafContext } from "../../src/commands/format.ts";
import { hasUuid, type SessionEntry } from "../../src/core/session/file.ts";
import { parseTreeNodeRef } from "../../src/core/tree/nodes.ts";
import {
  compareApiMessages,
  type ApiComparison,
} from "../../src/core/api-messages/compare-api-messages.ts";
import { toApiMessages } from "../../src/core/api-messages/to-api-messages.ts";
import { leafContextMismatch } from "../../src/loader-oracle/context-check.ts";
import { feedbackDenial, PLAIN_DENY } from "../../src/tui/permission-dialog.ts";
import { chatDecision, EMPTY_ANSWER } from "../../src/tui/question-dialog.ts";
import {
  captureInferenceRequest,
  splitPromptTurn,
} from "./capture-inference-request.ts";
import { assertVersions } from "./harness.ts";
import { scratchResumableSession } from "./resumable-session.ts";
import {
  assistantReply,
  type FixtureEntry,
  HAIKU,
  toolCall,
  toolResult,
  writeFixture,
} from "./session-fixture.ts";

/** A model the CLI turns mid-conversation system on for (docs/specs/api-messages.md, vocabulary). */
const GATED_MODEL = "claude-fable-5-1";
const SR_OPEN = "<system-reminder>\n";

interface WireTextBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

interface WireMessage {
  role: string;
  content: string | WireTextBlock[];
}

interface WireBody {
  model: string;
  messages: WireMessage[];
}

/** A text unit carrying a nonce: a string-content message or one text
 *  block of a block-content message, with the message's role. */
interface NonceCarrier {
  role: string;
  text: string;
}

interface FixtureOptions {
  /** The fixture reply's model; the CLI resumes with the session's last
   *  assistant model, so this is what pins the request's model. */
  model?: string;
  env?: Record<string, string>;
  /** Written to the session cwd before the capture. */
  claudeMd?: string;
  /** Rows the CLI drops by a loader quirk the product does not duplicate
   *  (docs/specs/context-tree.md, Edge cases): asserted kept in the leaf
   *  context, and both comparisons run with exactly these rows removed. */
  quirkDropped?: readonly EntryId[];
}

function attachmentEntry(
  attachment: Record<string, unknown>,
  rendered: unknown = null,
): FixtureEntry {
  return { type: "attachment", attachment, rendered };
}

function userPrompt(text: string, parentIndex?: number): FixtureEntry {
  return {
    type: "user",
    message: { role: "user", content: text },
    permissionMode: "dontAsk",
    promptSource: "sdk",
    ...(parentIndex === undefined ? {} : { parentIndex }),
  };
}

/** Criterion 1 on the fixture file: the context tree's leaf context agrees
 *  with the loader oracle, except that it keeps the `quirkDropped` rows the
 *  oracle drops. With quirk rows the check is order-insensitive. */
function assertContextTreeMatchesOracle(
  entries: SessionEntry[],
  quirkDropped: ReadonlySet<EntryId>,
): void {
  const mismatch = leafContextMismatch(entries);
  if (quirkDropped.size === 0) {
    assert.equal(mismatch, undefined, "context tree vs loader oracle");
    return;
  }
  assert.ok(mismatch !== undefined, "the loader oracle drops the quirk rows");
  const actualEntryIds = new Set(
    mismatch.actual.map((ref) => parseTreeNodeRef(ref).entryId),
  );
  assert.deepEqual(
    [...quirkDropped].filter((entryId) => !actualEntryIds.has(entryId)),
    [],
    "the context tree keeps every quirk-dropped row",
  );
  assert.deepEqual(
    mismatch.actual
      .filter((ref) => !quirkDropped.has(parseTreeNodeRef(ref).entryId))
      .toSorted(),
    mismatch.expected.toSorted(),
    "context tree vs loader oracle, quirk rows removed",
  );
}

/** One capture of a fixture session; the capture utility, the conversion
 *  of the session file as the resume left it and the comparison wired
 *  together, the comparison asserted zero failing (criterion 2), and the
 *  context tree asserted to agree with the loader oracle on the fixture
 *  file (criterion 1). Each capture gets its own cwd: the CLI reads
 *  CLAUDE.md and auto-memory from it. */
async function captureFixture(
  tail: FixtureEntry[],
  options: FixtureOptions = {},
): Promise<{ body: WireBody; comparison: ApiComparison }> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "api-context-cwd-"));
  if (options.claudeMd !== undefined) {
    fs.writeFileSync(path.join(cwd, "CLAUDE.md"), options.claudeMd);
  }
  const model = options.model ?? HAIKU;
  const resumableSession = scratchResumableSession(
    writeFixture(cwd, tail, model),
    undefined,
  );
  const promptNonce = randomUUID().slice(0, 8);
  let captured;
  try {
    captured = await captureInferenceRequest(
      {
        ...resumableSession,
        env: { ...resumableSession.env, ...options.env },
      },
      `Reply with exactly the word pong. (tag: ${promptNonce})`,
      promptNonce,
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
  const { request, all, entriesBeforePrompt } = captured;
  assert.ok(
    request !== undefined,
    `no /v1/messages request carried the prompt; saw ${all.map((capturedRequest) => capturedRequest.path).join(", ")}`,
  );
  const body = request.body as WireBody;
  assert.equal(body.model, model);
  const capture = splitPromptTurn(body, promptNonce);
  const quirkDropped = new Set(options.quirkDropped);
  const isQuirkDropped = (entry: SessionEntry): boolean =>
    hasUuid(entry) && quirkDropped.has(entry.uuid);
  const context = leafContext(entriesBeforePrompt);
  assert.equal(
    context.filter(isQuirkDropped).length,
    quirkDropped.size,
    "the leaf context keeps every quirk-dropped row",
  );
  const comparison = compareApiMessages(
    capture,
    toApiMessages(
      context.filter((entry) => !isQuirkDropped(entry)),
      { forceMidConversationSystem: capture.systemTail !== undefined },
    ),
  );
  assertContextTreeMatchesOracle(resumableSession.entries, quirkDropped);
  assert.deepEqual(comparison.failing, [], "conversion differences");
  return { body, comparison };
}

/** The per-type P3 probe: one attachment after the fixture reply. */
async function captureWith(
  attachment: Record<string, unknown>,
  options: { rendered?: unknown; env?: Record<string, string> } = {},
): Promise<WireBody> {
  const { body } = await captureFixture(
    [attachmentEntry(attachment, options.rendered)],
    { env: options.env },
  );
  return body;
}

function nonceCarriers(body: WireBody, nonce: string): NonceCarrier[] {
  return body.messages.flatMap(({ role, content }) =>
    typeof content === "string"
      ? content.includes(nonce)
        ? [{ role, text: content }]
        : []
      : content.flatMap((block) =>
          block.text?.includes(nonce) === true
            ? [{ role, text: block.text }]
            : [],
        ),
  );
}

function occurrences(body: WireBody, nonce: string): number {
  return JSON.stringify(body).split(nonce).length - 1;
}

/** The nonce appears exactly once on the wire, in one SR-wrapped text
 *  block of a user message whose text starts with `prefix`. */
function assertSrUserBlock(
  body: WireBody,
  nonce: string,
  prefix: string,
): void {
  assert.equal(occurrences(body, nonce), 1, "nonce once in the whole body");
  const carriers = nonceCarriers(body, nonce);
  assert.equal(carriers.length, 1);
  assert.equal(carriers[0]!.role, "user");
  assert.ok(
    carriers[0]!.text.startsWith(SR_OPEN + prefix),
    `expected ${JSON.stringify(SR_OPEN + prefix)} prefix, got ${JSON.stringify(carriers[0]!.text.slice(0, 200))}`,
  );
}

function nonce(type: string): string {
  return `ATT-${type}-${randomUUID().slice(0, 8)}`;
}

test("versions pinned", () => {
  assertVersions();
});

test("todo_reminder: renders nothing (a RENDERS_NOTHING type)", async () => {
  const marker = nonce("todo");
  const body = await captureWith({
    type: "todo_reminder",
    content: [{ content: marker, status: "pending", activeForm: marker }],
    itemCount: 1,
  });
  assert.equal(occurrences(body, marker), 0);
});

test("credential_org: renders nothing (a RENDERS_NOTHING type the CLI filters out)", async () => {
  const organizationUuid = newEntryId();
  const body = await captureWith({ type: "credential_org", organizationUuid });
  assert.equal(occurrences(body, organizationUuid), 0);
});

test("total_tokens_reminder: SR user block, text verbatim", async () => {
  const marker = nonce("tokens");
  const body = await captureWith({
    type: "total_tokens_reminder",
    text: `<total_tokens>${marker}</total_tokens>`,
  });
  assertSrUserBlock(
    body,
    marker,
    `<total_tokens>${marker}</total_tokens>\n</system-reminder>`,
  );
});

test("rendered replay: the persisted rendered content goes out verbatim, unwrapped, instead of the payload text", async () => {
  const payloadMarker = nonce("payload");
  const renderedMarker = nonce("rendered");
  const body = await captureWith(
    {
      type: "total_tokens_reminder",
      text: `<total_tokens>${payloadMarker}</total_tokens>`,
    },
    {
      rendered: [{ content: `<total_tokens>${renderedMarker}</total_tokens>` }],
    },
  );
  assert.equal(occurrences(body, payloadMarker), 0);
  assert.equal(occurrences(body, renderedMarker), 1);
  const carriers = nonceCarriers(body, renderedMarker);
  assert.equal(carriers.length, 1);
  assert.equal(carriers[0]!.role, "user");
  // The snapshot is replayed as stored: no <system-reminder> is re-applied.
  assert.equal(
    carriers[0]!.text,
    `<total_tokens>${renderedMarker}</total_tokens>`,
  );
});

// The env can only force mid-conversation system ON; HAIKU's default is
// the SR user block (asserted by the total_tokens_reminder test above and here).
test("CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM=1 → role system (block content, wrapper stripped); default for HAIKU → SR user block", async () => {
  const forcedMarker = nonce("forced");
  const forced = await captureWith(
    {
      type: "total_tokens_reminder",
      text: `<total_tokens>${forcedMarker}</total_tokens>`,
    },
    { env: { CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM: "1" } },
  );
  assert.equal(occurrences(forced, forcedMarker), 1);
  const forcedCarriers = nonceCarriers(forced, forcedMarker);
  assert.equal(forcedCarriers.length, 1);
  assert.equal(forcedCarriers[0]!.role, "system");
  assert.ok(
    forcedCarriers[0]!.text.startsWith(
      `<total_tokens>${forcedMarker}</total_tokens>`,
    ),
  );
  assert.ok(!forcedCarriers[0]!.text.startsWith(SR_OPEN));
  // Flushed at the end of the history, after the new prompt, joined with
  // the request-time `# Environment` attachment.
  assert.equal(forced.messages.at(-1)!.role, "system");
  assert.ok(forcedCarriers[0]!.text.includes("\n\n# Environment\n"));

  const defaultMarker = nonce("default");
  const unforced = await captureWith({
    type: "total_tokens_reminder",
    text: `<total_tokens>${defaultMarker}</total_tokens>`,
  });
  assertSrUserBlock(
    unforced,
    defaultMarker,
    `<total_tokens>${defaultMarker}</total_tokens>`,
  );
  assert.ok(!unforced.messages.some((message) => message.role === "system"));
});

// Verification table, "attachment after tool_result": the two snapshot
// texts fold into the tool_result block's string content. The fixture
// ends with an assistant: resuming an unsettled tail makes the CLI add a
// synthetic "Continue from where you left off." turn (docs/specs/api-messages.md, Edge cases).
test("attachment after tool_result: snapshot texts fold into the tool_result's string content", async () => {
  const marker = nonce("after-result");
  const texts = [
    `${SR_OPEN}Called the Read tool with the following input: {"file_path":"/n.txt"}\n</system-reminder>`,
    `${SR_OPEN}Result of calling the Read tool:\n1\t${marker}\n</system-reminder>`,
  ];
  const toolUseId = "toolu_fixture_read";
  const { body, comparison } = await captureFixture([
    assistantReply(
      [
        {
          type: "tool_use",
          id: toolUseId,
          name: "Read",
          input: { file_path: "/n.txt" },
        },
      ],
      HAIKU,
      "msg_fixture_tool",
    ),
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: toolUseId, content: "ok" },
        ],
      },
    },
    // The payload must be well-formed: the transcript loader drops `file`
    // attachments without `content` (docs/specs/api-messages.md, Edge cases).
    attachmentEntry(
      {
        type: "file",
        filename: "/n.txt",
        displayPath: "n.txt",
        content: {
          type: "text",
          file: {
            filePath: "/n.txt",
            content: marker,
            numLines: 1,
            startLine: 1,
            totalLines: 1,
          },
        },
      },
      texts.map((content) => ({ content })),
    ),
    assistantReply([{ type: "text", text: "read" }], HAIKU, "msg_fixture_done"),
  ]);
  const toolResultMessage = body.messages[3]!;
  assert.equal(toolResultMessage.role, "user");
  assert.deepEqual(toolResultMessage.content, [
    {
      type: "tool_result",
      tool_use_id: toolUseId,
      content: ["ok", ...texts].join("\n\n"),
    },
  ]);
  assert.equal(occurrences(body, marker), 1);
  assert.deepEqual(comparison.tolerated, []);
});

// Verification table, "request-time reminders": a CLAUDE.md in the cwd
// makes the CLI add reminder blocks to the prompt turn; the persisted
// attachment precedes them (the prefix rule), and they are reported as
// request-time, never as a difference.
test("request-time reminders follow the persisted trailing attachment in the prompt turn", async () => {
  const marker = nonce("persisted");
  const rule = nonce("claude-md");
  const { comparison } = await captureFixture(
    [
      attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
        {
          content: `${SR_OPEN}<total_tokens>${marker}</total_tokens>\n</system-reminder>`,
        },
      ]),
    ],
    { claudeMd: `Project rule ${rule}\n` },
  );
  const requestTimeTexts = comparison.requestTime.promptTurnBlocks.map(
    (block) => String(block.text),
  );
  assert.ok(requestTimeTexts.some((text) => text.includes(rule)));
  assert.ok(!requestTimeTexts.some((text) => text.includes(marker)));
  assert.deepEqual(comparison.tolerated, []);
});

// Verification table, "mid-conversation system": trailing attachments
// become the system tail — one text block, wrappers stripped whether the
// snapshot was persisted wrapped or bare, joined by "\n\n", continued by
// the request-time text.
test("mid-conversation system (forced): one system tail block, wrappers stripped, texts joined by a blank line", async () => {
  const wrapped = nonce("wrapped");
  const bare = nonce("bare");
  const { body, comparison } = await captureFixture(
    [
      // The CLI's own shape: a nested_memory without `content.content`
      // doesn't reach the wire.
      attachmentEntry(
        {
          type: "nested_memory",
          path: "/m/CLAUDE.md",
          displayPath: "/m/CLAUDE.md",
          content: { path: "/m/CLAUDE.md", type: "Project", content: wrapped },
        },
        [
          {
            content: `${SR_OPEN}Contents of /m/CLAUDE.md:\n\n${wrapped}\n</system-reminder>`,
          },
        ],
      ),
      attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
        { content: `<total_tokens>${bare}</total_tokens>` },
      ]),
    ],
    { env: { CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM: "1" } },
  );
  const tail = body.messages.at(-1)!;
  assert.equal(tail.role, "system");
  assert.ok(Array.isArray(tail.content));
  assert.equal(tail.content.length, 1);
  assert.ok(
    tail.content[0]!.text!.startsWith(
      `Contents of /m/CLAUDE.md:\n\n${wrapped}\n\n<total_tokens>${bare}</total_tokens>\n\n`,
    ),
  );
  assert.ok(comparison.requestTime.systemText!.startsWith("# Environment"));
  assert.deepEqual(comparison.tolerated, []);
});

// "recorded role": under mid-conversation system, an attachment entry
// whose `renderedRole` is "user" stays wrapped user text, though the same
// attachment without the field folds into the system tail (the fixture
// above); one recorded "system" folds. `recordedRole`
// (src/core/api-messages/to-api-messages.ts) relies on it.
test("recorded role: renderedRole decides whether an attachment folds into the system tail", async () => {
  const asUser = nonce("as-user");
  const asSystem = nonce("as-system");
  const { body, comparison } = await captureFixture(
    [
      {
        ...attachmentEntry(
          {
            type: "nested_memory",
            path: "/m/CLAUDE.md",
            displayPath: "/m/CLAUDE.md",
            content: { path: "/m/CLAUDE.md", type: "Project", content: asUser },
          },
          [
            {
              content: `${SR_OPEN}Contents of /m/CLAUDE.md:\n\n${asUser}\n</system-reminder>`,
            },
          ],
        ),
        renderedRole: "user",
      },
      {
        ...attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
          { content: `<total_tokens>${asSystem}</total_tokens>` },
        ]),
        renderedRole: "system",
      },
    ],
    { env: { CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM: "1" } },
  );
  const textOf = (message: (typeof body.messages)[number]): string =>
    typeof message.content === "string"
      ? message.content
      : message.content.map((block) => block.text ?? "").join("\n");
  const rolesHolding = (needle: string): string[] =>
    body.messages
      .filter((message) => textOf(message).includes(needle))
      .map((message) => message.role);
  assert.deepEqual(rolesHolding(asUser), ["user"]);
  assert.deepEqual(rolesHolding(asSystem), ["system"]);
  assert.ok(
    body.messages.some((message) =>
      textOf(message).includes(`${SR_OPEN}Contents of /m/CLAUDE.md:`),
    ),
    "the user-role text keeps its wrapper",
  );
  assert.deepEqual(comparison.tolerated, []);
});

test("recorded role user after a tool_result: a nested_memory text is a block of its own; another type's joins the result", async () => {
  const beside = nonce("beside");
  const joined = nonce("joined");
  const memoryText = `${SR_OPEN}Contents of /m/CLAUDE.md:\n\n${beside}\n</system-reminder>`;
  const tokensText = `${SR_OPEN}<total_tokens>${joined}</total_tokens>\n</system-reminder>`;
  const exchange = (
    toolUseId: string,
    attachment: FixtureEntry,
  ): FixtureEntry[] => [
    assistantReply(
      [
        {
          type: "tool_use",
          id: toolUseId,
          name: "Read",
          input: { file_path: "/n.txt" },
        },
      ],
      HAIKU,
      `msg_${toolUseId}`,
    ),
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: toolUseId, content: "ok" },
        ],
      },
    },
    { ...attachment, renderedRole: "user" },
  ];
  const { body, comparison } = await captureFixture(
    [
      ...exchange(
        "toolu_fixture_beside",
        attachmentEntry(
          {
            type: "nested_memory",
            path: "/m/CLAUDE.md",
            displayPath: "/m/CLAUDE.md",
            content: { path: "/m/CLAUDE.md", type: "Project", content: beside },
          },
          [{ content: memoryText }],
        ),
      ),
      ...exchange(
        "toolu_fixture_joined",
        attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
          { content: tokensText },
        ]),
      ),
      assistantReply(
        [{ type: "text", text: "read" }],
        HAIKU,
        "msg_fixture_done",
      ),
    ],
    { env: { CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM: "1" } },
  );
  const userContents = body.messages
    .filter((message) => message.role === "user")
    .map((message) => message.content);
  assert.deepEqual(
    userContents.find((content) => JSON.stringify(content).includes(beside)),
    [
      {
        type: "tool_result",
        tool_use_id: "toolu_fixture_beside",
        content: "ok",
      },
      { type: "text", text: memoryText },
    ],
  );
  assert.deepEqual(
    userContents.find((content) => JSON.stringify(content).includes(joined)),
    [
      {
        type: "tool_result",
        tool_use_id: "toolu_fixture_joined",
        content: `ok\n\n${tokensText}`,
      },
    ],
  );
  assert.deepEqual(comparison.tolerated, []);
});

// Verification table, "model-gated mid-conversation system": no env; the
// session's last assistant model turns the mode on, and the CLI adds an
// empty system message after the first user message.
test("model-gated mid-conversation system: system tail without the env, plus an empty system message after the first user", async () => {
  const marker = nonce("gated");
  const { body, comparison } = await captureFixture(
    [
      attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
        {
          content: `${SR_OPEN}<total_tokens>${marker}</total_tokens>\n</system-reminder>`,
        },
      ]),
    ],
    { model: GATED_MODEL },
  );
  assert.equal(body.messages[1]!.role, "system");
  assert.deepEqual(body.messages[1]!.content, []);
  const tail = body.messages.at(-1)!;
  assert.equal(tail.role, "system");
  assert.ok(
    Array.isArray(tail.content) &&
      tail.content[0]!.text!.startsWith(
        `<total_tokens>${marker}</total_tokens>\n\n# Environment`,
      ),
  );
  assert.deepEqual(
    comparison.tolerated.map((difference) => difference.tolerance),
    ["empty-system-message"],
  );
});

// Verification table, "thinking-only assistant dropped": the CLI removes
// an all-thinking assistant and then merges the users it separated.
test("thinking-only assistant dropped; the attachment user merges into the prompt turn", async () => {
  const marker = nonce("think");
  const { body } = await captureFixture([
    attachmentEntry({ type: "total_tokens_reminder", text: "payload" }, [
      {
        content: `${SR_OPEN}<total_tokens>${marker}</total_tokens>\n</system-reminder>`,
      },
    ]),
    assistantReply(
      [{ type: "thinking", thinking: "only thinking", signature: "sig" }],
      HAIKU,
      "msg_fixture_thinking",
    ),
  ]);
  assert.equal(body.messages.length, 3);
  assert.equal(occurrences(body, "only thinking"), 0);
  const promptTurn = body.messages[2]!;
  assert.equal(promptTurn.role, "user");
  assert.ok(Array.isArray(promptTurn.content));
  assert.equal(occurrences(body, marker), 1);
  assert.ok(promptTurn.content[0]!.text!.includes(marker));
});

// Verification table, "`tool_use` as persisted": the persisted block goes
// out whole, its `caller` annotation included.
test("tool call: the tool_use block goes out as persisted, caller annotation included", async () => {
  const toolUseId = "toolu_fixture_caller";
  const { body } = await captureFixture([
    assistantReply(
      [
        {
          type: "tool_use",
          id: toolUseId,
          name: "Read",
          input: { file_path: "/n.txt" },
          caller: { type: "direct" },
        },
      ],
      HAIKU,
      "msg_fixture_tool",
    ),
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: toolUseId, content: "ok" },
        ],
      },
    },
    assistantReply([{ type: "text", text: "read" }], HAIKU, "msg_fixture_done"),
  ]);
  const toolCall = body.messages[2]!;
  assert.equal(toolCall.role, "assistant");
  assert.deepEqual(toolCall.content, [
    {
      type: "tool_use",
      id: toolUseId,
      name: "Read",
      input: { file_path: "/n.txt" },
      caller: { type: "direct" },
    },
  ]);
});

// --- parallel groups: the loader's stage 3 (group expansion) --------------
//
// Stage numbers as in "The load pipeline" of
// docs/derisk/compact-boundary-injection/FINDINGS.md; the tail rule is
// README-20260922.md "Stage 3". The CLI recovers a group's off-path results
// and the tail chains (attachments, non-boundary system entries, meta users)
// hanging off its rows, and drops a tail chain that forks or reaches a
// non-tail entry. Each test pins one assumption of ToolGroupLinearizer
// (src/core/tree/tool-group-linearizer.ts) and of the loader oracle
// (src/loader-oracle/loaded-context.ts).

const PARALLEL_ID = "msg_fixture_parallel";
const GROUP_IDS = {
  bash: "toolu_fixture_par_bash",
  skill: "toolu_fixture_par_skill",
  read: "toolu_fixture_par_read",
};
/** Fixture positions in skillGroup, after writeFixture's two prefix entries. */
const GROUP_INDEX = { bash: 2, skill: 3, read: 4, skillResult: 6 };

/** The meta user entry the CLI writes under a Skill result. */
function skillBody(marker: string, parentIndex?: number): FixtureEntry {
  return {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "text", text: `Skill body ${marker}` }],
    },
    isMeta: true,
    sourceToolUseID: GROUP_IDS.skill,
    ...(parentIndex === undefined ? {} : { parentIndex }),
  };
}

function tokensAttachment(marker: string, parentIndex?: number): FixtureEntry {
  return {
    ...attachmentEntry({
      type: "total_tokens_reminder",
      text: `<total_tokens>${marker}</total_tokens>`,
    }),
    ...(parentIndex === undefined ? {} : { parentIndex }),
  };
}

/** Session ba00041e's Skill-in-a-parallel-group shape: Bash, Skill and
 *  Read calls; the Bash and Skill results; `skillTails` chained under the
 *  Skill result (GROUP_INDEX.skillResult); then the Read result and a
 *  reply. */
function skillGroup(skillTails: FixtureEntry[]): FixtureEntry[] {
  return [
    toolCall(GROUP_IDS.bash, "Bash", PARALLEL_ID),
    toolCall(GROUP_IDS.skill, "Skill", PARALLEL_ID),
    toolCall(GROUP_IDS.read, "Read", PARALLEL_ID),
    toolResult(GROUP_IDS.bash, GROUP_INDEX.bash),
    toolResult(GROUP_IDS.skill, GROUP_INDEX.skill),
    ...skillTails,
    toolResult(GROUP_IDS.read, GROUP_INDEX.read),
    assistantReply([{ type: "text", text: "done" }], HAIKU, "msg_fixture_done"),
  ];
}

/** Each text occurs exactly once in the request body, in this order. */
function assertWireOrder(body: WireBody, texts: string[]): void {
  const json = JSON.stringify(body);
  for (const text of texts) {
    assert.equal(occurrences(body, text), 1, text);
  }
  const positions = texts.map((text) => json.indexOf(text));
  assert.deepEqual(
    positions,
    positions.toSorted((a, b) => a - b),
    `wire order of ${texts.join(", ")}`,
  );
}

/** How the result starts that a resumed CLI writes for an unanswered call
 *  of the trailing turn (docs/derisk/compact-boundary-injection/FINDINGS.md,
 *  "The load pipeline", stage 4, default wording). */
const HEALED_RESULT_PREFIX = "[Tool call interrupted: the session ended";

const groupResults = Object.values(GROUP_IDS).map((id) => `ok ${id}`);

// The merged user message carries the tool_result blocks first, in file
// order, then the text blocks; an attachment folds into the tool_result
// before it.
test("parallel group with a skill body before a sibling result: the attachment folds into the Skill result, the body follows the results", async () => {
  const skillMarker = nonce("skill-body");
  const attachmentMarker = nonce("mid-group");
  const { body } = await captureFixture(
    skillGroup([skillBody(skillMarker), tokensAttachment(attachmentMarker)]),
  );
  assertWireOrder(body, [
    `ok ${GROUP_IDS.bash}`,
    `ok ${GROUP_IDS.skill}`,
    attachmentMarker,
    `ok ${GROUP_IDS.read}`,
    skillMarker,
  ]);
});

test("parallel group: a non-boundary system entry is a tail row; the attachment under it goes out", async () => {
  const marker = nonce("under-system");
  const { body } = await captureFixture(
    skillGroup([
      {
        type: "system",
        subtype: "turn_duration",
        durationMs: 5,
        isMeta: false,
      },
      tokensAttachment(marker),
    ]),
  );
  assertWireOrder(body, [
    ...groupResults.slice(0, 2),
    marker,
    groupResults[2]!,
  ]);
});

// Written after the group's last row, the chain is a branch of the context
// tree too. Mid-group, its non-tail entry ends the group early in the
// context tree (docs/specs/context-tree.md, Edge cases, "tail chains the
// loader drops").
test("parallel group: a tail chain after the group that reaches a non-tail entry is dropped whole", async () => {
  const bodyMarker = nonce("body");
  const promptMarker = nonce("prompt");
  const readResultIndex = 7;
  const { body } = await captureFixture([
    ...skillGroup([]).slice(0, -1),
    skillBody(bodyMarker, GROUP_INDEX.skillResult),
    userPrompt(promptMarker),
    {
      ...assistantReply(
        [{ type: "text", text: "done" }],
        HAIKU,
        "msg_fixture_done",
      ),
      parentIndex: readResultIndex,
    },
  ]);
  assertWireOrder(body, groupResults);
  assert.equal(occurrences(body, bodyMarker), 0);
  assert.equal(occurrences(body, promptMarker), 0);
});

// Quirk pins (docs/specs/context-tree.md, Edge cases, "tail chains the
// loader drops"): each test passes while the CLI drops the chain and the
// product keeps it; it fails when an SDK bump changes either side.
test("quirk: the CLI drops a forked tail chain; the context tree keeps it", async () => {
  const bodyMarker = nonce("body");
  const leftMarker = nonce("left");
  const rightMarker = nonce("right");
  const bodyIndex = GROUP_INDEX.skillResult + 1;
  const chainEntryIds = [newEntryId(), newEntryId(), newEntryId()] as const;
  const { body } = await captureFixture(
    skillGroup([
      { ...skillBody(bodyMarker), uuid: chainEntryIds[0] },
      { ...tokensAttachment(leftMarker, bodyIndex), uuid: chainEntryIds[1] },
      { ...tokensAttachment(rightMarker, bodyIndex), uuid: chainEntryIds[2] },
    ]),
    { quirkDropped: chainEntryIds },
  );
  assertWireOrder(body, groupResults);
  for (const marker of [bodyMarker, leftMarker, rightMarker]) {
    assert.equal(occurrences(body, marker), 0, marker);
  }
});

test("quirk: the CLI recovers no tails of a same-id group without a tool call; the context tree keeps them", async () => {
  const partMarker = nonce("part");
  const attachmentMarker = nonce("off-path");
  const firstPartIndex = 2;
  const attachmentEntryId = newEntryId();
  const { body } = await captureFixture(
    [
      assistantReply(
        [{ type: "text", text: partMarker }],
        HAIKU,
        "msg_no_call",
      ),
      {
        ...tokensAttachment(attachmentMarker, firstPartIndex),
        uuid: attachmentEntryId,
      },
      {
        ...assistantReply(
          [{ type: "text", text: "part two" }],
          HAIKU,
          "msg_no_call",
        ),
        parentIndex: firstPartIndex,
      },
      userPrompt("next"),
      assistantReply(
        [{ type: "text", text: "done" }],
        HAIKU,
        "msg_fixture_done",
      ),
    ],
    { quirkDropped: [attachmentEntryId] },
  );
  assert.equal(occurrences(body, partMarker), 1);
  assert.equal(occurrences(body, attachmentMarker), 0);
});

// The leaf is never a tail row, so the leaf walk stops at the result and the
// preserved attachment after it comes back only through stage 3 (session
// 7fdff629; the loader-oracle test "stage 3: a preserved tail row the leaf
// climb cut off is recovered relinked").
test("compaction: a preserved tail row after the leaf goes out after its result", async () => {
  const summaryMarker = nonce("summary");
  const attachmentMarker = nonce("preserved-tail");
  const toolUseId = "toolu_fixture_preserved";
  const callEntryId = newEntryId();
  const resultEntryId = newEntryId();
  const attachmentEntryId = newEntryId();
  const preserved = [callEntryId, resultEntryId, attachmentEntryId];
  const boundaryEntryId = newEntryId();
  const summaryEntryId = newEntryId();
  const { body } = await captureFixture([
    {
      ...toolCall(toolUseId, "Bash", "msg_fixture_preserved"),
      uuid: callEntryId,
    },
    { ...toolResult(toolUseId), uuid: resultEntryId },
    { ...tokensAttachment(attachmentMarker), uuid: attachmentEntryId },
    {
      type: "system",
      subtype: "compact_boundary",
      content: "Conversation compacted",
      isMeta: false,
      level: "info",
      uuid: boundaryEntryId,
      parentIndex: null,
      logicalParentUuid: attachmentEntryId,
      compactMetadata: {
        trigger: "auto",
        preTokens: 40000,
        durationMs: 1,
        postTokens: 1000,
        preservedMessages: {
          anchorUuid: summaryEntryId,
          uuids: preserved,
          allUuids: preserved,
        },
      },
    },
    {
      type: "user",
      uuid: summaryEntryId,
      message: { role: "user", content: `Summary ${summaryMarker}` },
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
    },
  ]);
  assertWireOrder(body, [summaryMarker, `ok ${toolUseId}`, attachmentMarker]);
  assert.equal(occurrences(body, "alpha"), 0, "the pre-boundary prefix is cut");
});

// README-20260922.md "Stage 4": the CLI heals the unresolved calls of the
// file's trailing turn. ToolGroupLinearizer.excludedAtEnd keeps them when the group's
// last row is a result; a tail row after it leaves that unchanged.
test("heal: a file ending at a tail row after a half-answered group keeps the unanswered call, healed", async () => {
  const marker = nonce("trailing-tail");
  const answered = "toolu_fixture_heal_answered";
  const unanswered = "toolu_fixture_heal_unanswered";
  const { body } = await captureFixture([
    toolCall(answered, "Bash", "msg_fixture_heal"),
    toolCall(unanswered, "Bash", "msg_fixture_heal"),
    toolResult(answered, 2),
    tokensAttachment(marker),
  ]);
  assertWireOrder(body, [`ok ${answered}`, marker, HEALED_RESULT_PREFIX]);
  assert.equal(occurrences(body, unanswered), 2, "tool_use and healed result");
});

// Session ba00041e, prefixes 743/748: a refusal system entry and an
// assistant of another message under a call, written before the call's
// result.
test("refusal branch under a call: the call and its later result go out, the branch does not", async () => {
  const marker = nonce("refusal-branch");
  const toolUseId = "toolu_fixture_refused";
  const callIndex = 2;
  const { body } = await captureFixture([
    toolCall(toolUseId, "Bash", "msg_fixture_refused"),
    {
      type: "system",
      subtype: "model_refusal_no_fallback",
      content: "refused",
      isMeta: false,
      level: "warning",
    },
    assistantReply(
      [{ type: "text", text: marker }],
      HAIKU,
      "msg_fixture_other",
    ),
    toolResult(toolUseId, callIndex),
    assistantReply([{ type: "text", text: "done" }], HAIKU, "msg_fixture_done"),
  ]);
  assert.equal(occurrences(body, marker), 0);
  assert.equal(
    occurrences(body, toolUseId),
    3,
    "tool_use id, tool_result tool_use_id and its `ok` content",
  );
  assert.equal(occurrences(body, `ok ${toolUseId}`), 1);
});

// Verification table, "foreign-model thinking dropped": thinking of an
// assistant whose model is not the request's model is removed; its text
// stays.
test("foreign thinking: another model's thinking block is dropped, its text kept", async () => {
  const marker = nonce("foreign");
  const { body } = await captureFixture([
    assistantReply(
      [
        { type: "thinking", thinking: "foreign thought", signature: "sig" },
        { type: "text", text: marker },
      ],
      "claude-opus-4-1-20250805",
      "msg_fixture_foreign",
    ),
    userPrompt("and now haiku"),
    assistantReply(
      [{ type: "text", text: "haiku" }],
      HAIKU,
      "msg_fixture_haiku",
    ),
  ]);
  assert.equal(body.model, HAIKU);
  assert.equal(occurrences(body, "foreign thought"), 0);
  assert.deepEqual(body.messages[2]!.content, [{ type: "text", text: marker }]);
});

// Verification table, "branch: only the leaf chain is sent": a user
// branching off the fixture reply leaves the earlier sibling turn behind.
test("branch: the abandoned sibling turn is absent; the leaf chain goes out", async () => {
  const abandoned = nonce("abandoned");
  const live = nonce("live");
  const { body } = await captureFixture([
    userPrompt(abandoned),
    assistantReply(
      [{ type: "text", text: "dead end" }],
      HAIKU,
      "msg_fixture_dead",
    ),
    userPrompt(live, 1),
    assistantReply(
      [{ type: "text", text: "alive" }],
      HAIKU,
      "msg_fixture_live",
    ),
  ]);
  assert.equal(occurrences(body, abandoned), 0);
  assert.equal(occurrences(body, "dead end"), 0);
  assert.equal(occurrences(body, live), 1);
  assert.equal(body.messages[2]!.content, live);
});

// docs/specs/ask-user-question.md, criterion 5: persisted AskUserQuestion
// exchanges (and an amend feedback deny) go out as converted. The
// tool_result texts and toolUseResult shapes are as the CLI persisted them
// in tests/sdk/ask-user-question.test.ts's runs.
const PET_INPUT: AskUserQuestionInput = {
  questions: [
    {
      question: "Do you prefer cats or dogs?",
      header: "Pet",
      options: [
        { label: "Cats", description: "Feline companions" },
        { label: "Dogs", description: "Canine companions" },
      ],
      multiSelect: false,
    },
  ],
};
const LAYOUT_INPUT: AskUserQuestionInput = {
  questions: [
    {
      question: "Which layout?",
      header: "Layout",
      options: [
        { label: "Grid", description: "cells", preview: "Items in cells." },
        { label: "List", description: "rows", preview: "One per row." },
      ],
      multiSelect: false,
    },
  ],
};

const denialText = (decision: PermissionResult): string =>
  decision.behavior === "deny" ? decision.message : "";

/** One tool call answered by `result`, then a closing reply; asserts the
 *  tool_result goes out with the persisted content and error flag. */
async function captureToolExchange(
  name: string,
  input: ToolInputSchemas,
  result: { content: string; isError: boolean; toolUseResult: unknown },
): Promise<void> {
  const toolUseId = `toolu_fixture_${name}`;
  const { body } = await captureFixture([
    assistantReply(
      [{ type: "tool_use", id: toolUseId, name, input }],
      HAIKU,
      "msg_fixture_ask",
    ),
    {
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: toolUseId,
            content: result.content,
            ...(result.isError ? { is_error: true } : {}),
          },
        ],
      },
      toolUseResult: result.toolUseResult,
    },
    assistantReply([{ type: "text", text: "ok" }], HAIKU, "msg_fixture_done"),
  ]);
  const toolResult = body.messages
    .flatMap(({ content }) => (typeof content === "string" ? [] : content))
    .find(
      (block) =>
        block.type === "tool_result" && block.tool_use_id === toolUseId,
    );
  assert.equal(toolResult?.content, result.content);
  assert.equal(toolResult?.is_error === true, result.isError);
}

test("AskUserQuestion answered: the tool_result goes out as persisted", async () => {
  await captureToolExchange(
    "AskUserQuestion",
    { ...PET_INPUT },
    {
      content:
        'Your questions have been answered: "Do you prefer cats or dogs?"="Dogs". You can now continue with these answers in mind.',
      isError: false,
      toolUseResult: {
        ...PET_INPUT,
        answers: { "Do you prefer cats or dogs?": "Dogs" },
        annotations: {},
      },
    },
  );
});

test("AskUserQuestion answered with annotations: preview and notes in the tool_result", async () => {
  const annotations = {
    "Which layout?": { preview: "Items in cells.", notes: "tight spacing" },
  };
  await captureToolExchange(
    "AskUserQuestion",
    { ...LAYOUT_INPUT },
    {
      content:
        'The user answered: "Which layout?"="Grid" selected preview:\nItems in cells. notes: tight spacing. Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.',
      isError: false,
      toolUseResult: {
        ...LAYOUT_INPUT,
        answers: { "Which layout?": "Grid" },
        annotations,
      },
    },
  );
});

for (const [label, input, text] of [
  ["plain deny", PET_INPUT, denialText(PLAIN_DENY)],
  ["chat deny", PET_INPUT, denialText(chatDecision(PET_INPUT, [EMPTY_ANSWER]))],
] as const) {
  test(`AskUserQuestion ${label}: the deny message goes out verbatim`, async () => {
    await captureToolExchange(
      "AskUserQuestion",
      { ...input },
      { content: text, isError: true, toolUseResult: `Error: ${text}` },
    );
  });
}

test("amend feedback deny: the feedback deny goes out verbatim", async () => {
  const text = denialText(feedbackDenial("use ls instead"));
  await captureToolExchange(
    "Bash",
    { command: "rm -rf /tmp/x", description: "Remove x" },
    { content: text, isError: true, toolUseResult: `Error: ${text}` },
  );
});
