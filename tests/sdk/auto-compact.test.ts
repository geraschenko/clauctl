// SDK expectation: what a compaction writes between its boundary and its
// anchor (the summary), for the auto and the manual trigger, and the order
// in which those entries reach the assistant's context. Pins
// docs/specs/presentation-policy/elements-as-data/sdk-surprises.md,
// criterion 5; `anchorChainStep`
// (src/core/protocol-server/tracked-session-log.ts) relies on the parent
// chain asserted here, and is run over each file the CLI wrote.
//
// The auto-compaction is provoked without filling a context window: the
// CLI measures the context from the `usage` the API reports, so the shim
// claims CLAIMED_INPUT_TOKENS on one reply and the next prompt compacts.
// FREE: answering shim.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { leafContext } from "../../src/commands/format.ts";
import { compareApiMessages } from "../../src/core/api-messages/compare-api-messages.ts";
import { toApiMessages } from "../../src/core/api-messages/to-api-messages.ts";
import {
  asSessionId,
  type EntryId,
  type SessionId,
} from "../../src/core/ids.ts";
import { CanonicalEntryFilter } from "../../src/core/session/entry-stream.ts";
import {
  entriesById,
  hasUuid,
  readSessionEntries,
  sessionFilePath,
  type SessionEntry,
  type UuidEntry,
} from "../../src/core/session/file.ts";
import { anchorChainStep } from "../../src/core/protocol-server/index.ts";
import {
  buildTree,
  SessionTreeBuilder,
} from "../../src/core/tree/build-tree.ts";
import { toContextTree } from "../../src/core/tree/context-tree.ts";
import { toDisplayTree } from "../../src/core/tree/display-tree.ts";
import {
  formatTreeNodeRef,
  parseTreeNodeRef,
} from "../../src/core/tree/nodes.ts";
import { leafContextMismatch } from "../../src/loader-oracle/context-check.ts";
import { startAnsweringShim, type TextReply } from "./answering-shim.ts";
import {
  captureInferenceRequest,
  splitPromptTurn,
} from "./capture-inference-request.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";
import { HAIKU } from "./session-fixture.ts";

/** The smallest window the settings schema accepts (binary anchor
 *  `autoCompactWindow:`, an integer with a minimum of 100000). */
const AUTO_COMPACT_WINDOW = 100_000;
/** Above the window's threshold: the window less the output reserve
 *  (20000) and a buffer (13000), so 67000. */
const CLAIMED_INPUT_TOKENS = 90_000;
/** Turns before the compaction. With one turn, or with replies that share
 *  a message id, the CLI refuses to compact (`compact_error:
 *  "too_few_groups"`). */
const TURNS_BEFORE = 5;
/** A CLI that never ends the query would hang the test. */
const TIMEOUT_MS = 90_000;

type Trigger = "auto" | "manual";

interface WireMessage {
  role: string;
  content: unknown;
}

interface Compaction {
  /** The session file before the resume. */
  entries: SessionEntry[];
  /** Messages of the first request after the compaction, same process. */
  liveMessages: WireMessage[];
  /** Messages of the first request after resuming the file. */
  resumeMessages: WireMessage[];
  /** The resume request's body and its prompt's nonce. */
  resumeBody: unknown;
  resumeNonce: string;
  /** The session file as the resume left it, cut before its prompt. */
  entriesBeforeResumePrompt: SessionEntry[];
}

const userMessage = (text: string): SDKUserMessage => ({
  type: "user",
  message: { role: "user", content: text },
  parent_tool_use_id: null,
});

/** `content` with every block's `cache_control` removed: the cache
 *  breakpoint sits on the request's last message, wherever that is. */
function withoutCacheControl(messages: WireMessage[]): WireMessage[] {
  return messages.map(({ role, content }) => ({
    role,
    content: Array.isArray(content)
      ? content.map((block: Record<string, unknown>) => {
          const { cache_control: _cacheControl, ...rest } = block;
          return rest;
        })
      : [{ type: "text", text: content }],
  }));
}

function lastMessageText(body: unknown): string {
  const messages = (body as { messages?: WireMessage[] }).messages ?? [];
  return JSON.stringify(messages.at(-1)?.content ?? "");
}

/** One session compacted by `trigger`, prompted once more, then resumed
 *  and prompted again. */
async function compact(trigger: Trigger): Promise<Compaction> {
  assertVersions();
  const claimNonce = `CLAIM-${trigger}`;
  const liveNonce = `LIVE-${trigger}`;
  const resumeNonce = `RESUME-${trigger}`;
  const prompts = [
    ...Array.from(
      { length: TURNS_BEFORE - 1 },
      (_, index) => `say hi ${index}`,
    ),
    `say hi (tag: ${claimNonce})`,
    ...(trigger === "manual" ? ["/compact"] : []),
    `say hi (tag: ${liveNonce})`,
  ];
  const shim = await startAnsweringShim((body): TextReply | undefined =>
    trigger === "auto" &&
    (body as { stream?: boolean }).stream === true &&
    lastMessageText(body).includes(claimNonce)
      ? { text: "ok", inputTokens: CLAIMED_INPUT_TOKENS }
      : undefined,
  );
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clauctl-sdktest-"));
  fs.writeFileSync(path.join(cwd, "CLAUDE.md"), "Prefer short answers.\n");
  const configDir = makeConfigDir(
    `auto-compact-${trigger}`,
    { autoCompactWindow: AUTO_COMPACT_WINDOW },
    "never-expiring",
  );
  const env = baseEnv(configDir, {
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${shim.port}`,
  });
  let wake: (() => void) | undefined;
  let finishedTurns = 0;
  async function* input(): AsyncGenerator<SDKUserMessage> {
    for (const [index, prompt] of prompts.entries()) {
      while (finishedTurns < index) {
        await new Promise<void>((resolve) => (wake = resolve));
      }
      yield userMessage(prompt);
    }
    while (finishedTurns < prompts.length) {
      await new Promise<void>((resolve) => (wake = resolve));
    }
  }
  const liveQuery = query({
    prompt: input(),
    options: { cwd, model: HAIKU, permissionMode: "dontAsk", env },
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    liveQuery.close();
  }, TIMEOUT_MS);
  let sessionId: SessionId | undefined;
  try {
    for await (const frame of liveQuery) {
      if (frame.type === "system" && frame.subtype === "init") {
        sessionId ??= asSessionId(frame.session_id);
      }
      if (frame.type === "result") {
        finishedTurns += 1;
        wake?.();
      }
    }
  } finally {
    clearTimeout(timer);
    shim.close();
  }
  assert.equal(timedOut, false, "the query did not end on its own");
  assert.ok(sessionId, "no system/init");
  const liveRequest = shim.requests.find(
    (request) =>
      request.path.startsWith("/v1/messages") &&
      lastMessageText(request.body).includes(liveNonce),
  );
  assert.ok(liveRequest, "no request carried the prompt after the compaction");
  const sessionFile = sessionFilePath(configDir, cwd, sessionId);
  const entries = readSessionEntries(sessionFile);
  const resumeCapture = await captureInferenceRequest(
    { env, cwd, sessionId, sessionFile, entries, restore: () => {} },
    `say hi (tag: ${resumeNonce})`,
    resumeNonce,
  );
  assert.ok(resumeCapture.request, "no request carried the resume prompt");
  const messagesOf = (body: unknown): WireMessage[] =>
    (body as { messages: WireMessage[] }).messages;
  return {
    entries,
    liveMessages: messagesOf(liveRequest.body),
    resumeMessages: messagesOf(resumeCapture.request.body),
    resumeBody: resumeCapture.request.body,
    resumeNonce,
    entriesBeforeResumePrompt: resumeCapture.entriesBeforePrompt,
  };
}

/** The rows from the compact boundary through its anchor, in file order. */
function boundaryToAnchor(entries: SessionEntry[]): UuidEntry[] {
  const boundaryIndex = entries.findIndex(
    (entry) => entry.type === "system" && entry.subtype === "compact_boundary",
  );
  assert.ok(boundaryIndex >= 0, "no compact boundary");
  assert.equal(
    entries.filter((entry) => entry.subtype === "compact_boundary").length,
    1,
    "one compaction",
  );
  const anchorIndex = entries.findIndex(
    (entry, index) => index > boundaryIndex && entry.isCompactSummary === true,
  );
  assert.ok(anchorIndex >= 0, "no summary after the boundary");
  return entries.slice(boundaryIndex, anchorIndex + 1).filter(hasUuid);
}

/** The `awaiting-anchor` anomalies the daemon raises over `entries`:
 *  each entry through the session tree and `anchorChainStep`, as the
 *  session tracker and TrackedSessionLog wire them (an entry without a
 *  uuid reaches the step and not the tree). */
function anchorChainAnomalies(entries: SessionEntry[]): string[] {
  const sessionTree = new SessionTreeBuilder((message) =>
    assert.fail(`invalid entry: ${message}`),
  );
  const anomalyDetails: string[] = [];
  let anchorChainTip: EntryId | undefined;
  for (const entry of entries) {
    if (hasUuid(entry)) sessionTree.push(entry);
    const { tip, anomalyDetail } = anchorChainStep(
      anchorChainTip,
      entry,
      sessionTree.awaitingAnchors,
    );
    anchorChainTip = tip;
    if (anomalyDetail !== undefined) anomalyDetails.push(anomalyDetail);
  }
  return anomalyDetails;
}

/** A row's kind as the pinned orders name it. */
function rowKind(entry: SessionEntry): string {
  if (entry.type === "attachment") {
    return `attachment:${(entry.attachment as { type: string }).type}`;
  }
  if (entry.type === "system") return `system:${String(entry.subtype)}`;
  return entry.isCompactSummary === true ? "summary" : String(entry.type);
}

/** The entry ids on the display path of `entries`, root first. */
function displayPath(entries: SessionEntry[]): EntryId[] {
  const filter = new CanonicalEntryFilter();
  const canonical = entries.flatMap((entry) => {
    const canonicalEntry = filter.accept(entry);
    return canonicalEntry === undefined ? [] : [canonicalEntry];
  });
  const byEntryId = entriesById(canonical);
  const fullTree = buildTree(canonical, () => {});
  const contextTree = toContextTree(fullTree, byEntryId);
  const displayTree = toDisplayTree(fullTree, contextTree, byEntryId);
  assert.ok(contextTree.leaf, "no leaf");
  const leafRow = displayTree.nearestVisibleNode(contextTree.leaf);
  assert.ok(leafRow, "the leaf has no visible row");
  const path: EntryId[] = [];
  for (
    let node: string | null | undefined = formatTreeNodeRef(leafRow);
    node !== null && node !== undefined;
    node = displayTree.parentMap.get(node)
  ) {
    path.unshift(parseTreeNodeRef(node).entryId);
  }
  return path;
}

const BETWEEN_BOUNDARY_AND_ANCHOR: Record<Trigger, string[]> = {
  auto: [
    "attachment:instructions",
    "attachment:session_context",
    "attachment:date",
  ],
  manual: [],
};

for (const trigger of ["auto", "manual"] as const) {
  test(`${trigger} compaction: ${BETWEEN_BOUNDARY_AND_ANCHOR[trigger].length} attachments between boundary and summary, one parent chain; live and resumed contexts agree`, async () => {
    const compaction = await compact(trigger);
    const rows = boundaryToAnchor(compaction.entries);
    const boundary = rows[0]!;
    const anchor = rows.at(-1)!;

    // Entry order.
    assert.deepEqual(rows.map(rowKind), [
      "system:compact_boundary",
      ...BETWEEN_BOUNDARY_AND_ANCHOR[trigger],
      "summary",
    ]);
    const compactMetadata = boundary.compactMetadata as {
      trigger: string;
      preservedMessages?: { anchorUuid: string };
    };
    assert.equal(compactMetadata.trigger, trigger);
    assert.equal(compactMetadata.preservedMessages?.anchorUuid, anchor.uuid);
    // Each row parents on the row before it, from the boundary on.
    assert.equal(boundary.parentUuid, null);
    assert.deepEqual(
      rows.slice(1).map((row) => row.parentUuid),
      rows.slice(0, -1).map((row) => row.uuid),
    );

    // The daemon raises no anomaly over the file, uuid-less rows included.
    assert.deepEqual(anchorChainAnomalies(compaction.entries), []);

    // The same process and a resumed one send the same context.
    const liveMessages = withoutCacheControl(compaction.liveMessages);
    assert.deepEqual(
      withoutCacheControl(compaction.resumeMessages).slice(
        0,
        liveMessages.length,
      ),
      liveMessages,
    );

    // The resumed context is the conversion of the context tree's leaf
    // context, and the context tree agrees with the loader oracle.
    const capture = splitPromptTurn(
      compaction.resumeBody,
      compaction.resumeNonce,
    );
    const comparison = compareApiMessages(
      capture,
      toApiMessages(leafContext(compaction.entriesBeforeResumePrompt), {
        forceMidConversationSystem: capture.systemTail !== undefined,
      }),
    );
    assert.deepEqual(comparison.failing, [], "conversion differences");
    assert.equal(
      leafContextMismatch(compaction.entries),
      undefined,
      "context tree vs loader oracle",
    );

    // The context tree starts the context with the entries after the
    // boundary, in file order; the display tree shows them there too,
    // under the boundary.
    const rowIds = rows.map((row) => row.uuid);
    assert.deepEqual(
      leafContext(compaction.entries)
        .slice(0, rows.length - 1)
        .map((entry) => entry.uuid),
      rowIds.slice(1),
    );
    const displayPathIds = displayPath(compaction.entries);
    const boundaryAt = displayPathIds.indexOf(boundary.uuid);
    assert.ok(boundaryAt > 0, "the boundary is shown below earlier entries");
    assert.deepEqual(
      displayPathIds.slice(boundaryAt, boundaryAt + rows.length),
      rowIds,
    );
  });
}
