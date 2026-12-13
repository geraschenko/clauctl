/**
 * normalizePreservedUuids unit tests (docs/specs/loaded-context.md):
 * completion of mismatched tool call/result pairs from the file, and the
 * fail-closed rejections whose presented context would silently diverge
 * from the list; buildBoundaryEntries shape tests. Fixture shapes mirror real sessions (parallel group structure
 * from parity fixture readonly-fold.jsonl). Probe ids (e.g. P10, p19,
 * p20-part1) cite docs/derisk/compact-boundary-injection/FINDINGS.md.
 */

import { newEntryId, newSessionId } from "../ids.ts";
import assert from "node:assert/strict";
import type { UUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  appendSessionEntries,
  entriesById,
  readSessionEntries,
  type SessionEntry,
} from "../session/file.ts";
import {
  buildBoundaryEntries,
  normalizePreservedUuids,
} from "./set-context.ts";
import {
  assistantEntry,
  callEntry,
  resultEntry,
  thinkingEntry,
  userEntry,
} from "../session/entry-fixtures.ts";

// --- completion ------------------------------------------------------------

test("a missing result is inserted immediately after its call and reported", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_1",
    callId: "toolu_1",
  });
  const result = resultEntry(call, { sessionId });
  const u2 = userEntry({ parentUuid: result.uuid, sessionId });
  const normalized = normalizePreservedUuids(
    [u1.uuid, call.uuid, u2.uuid],
    entriesById([u1, call, result, u2]),
  );
  assert.deepEqual(normalized, {
    ok: true,
    entryIds: [u1.uuid, call.uuid, result.uuid, u2.uuid],
    completionEntryIds: [result.uuid],
  });
});

test("a missing call is inserted immediately before its result and reported", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_1",
    callId: "toolu_1",
  });
  const result = resultEntry(call, { sessionId });
  const normalized = normalizePreservedUuids(
    [u1.uuid, result.uuid],
    entriesById([u1, call, result]),
  );
  assert.deepEqual(normalized, {
    ok: true,
    entryIds: [u1.uuid, call.uuid, result.uuid],
    completionEntryIds: [call.uuid],
  });
});

test("a complete list passes through with nothing added", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_1",
    callId: "toolu_1",
  });
  const result = resultEntry(call, { sessionId });
  const requested = [u1.uuid, call.uuid, result.uuid];
  assert.deepEqual(
    normalizePreservedUuids(requested, entriesById([u1, call, result])),
    { ok: true, entryIds: requested, completionEntryIds: [] },
  );
  // The empty list (deliberate context reset, P10; see file comment) is
  // also complete.
  assert.deepEqual(normalizePreservedUuids([], entriesById([u1])), {
    ok: true,
    entryIds: [],
    completionEntryIds: [],
  });
});

test("only the requested calls' pairs are completed — an omitted sibling pair stays omitted (p20-part1; see file comment)", () => {
  // Parallel group thinking + callA + callB; the list keeps only
  // callA's pair. Legal: the cut removes callB and resultB from the
  // recovery universe, so the exclusion is presented as-is.
  const sessionId = newSessionId();
  const messageId = "msg_par";
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
  });
  const callA = callEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_A",
  });
  const callB = callEntry({
    parentUuid: callA.uuid,
    sessionId,
    apiMessageId: messageId,
    callId: "toolu_B",
  });
  const resultB = resultEntry(callB, { sessionId });
  const resultA = resultEntry(callA, { sessionId });
  const byEntryId = entriesById([u1, thinking, callA, callB, resultB, resultA]);
  assert.deepEqual(
    normalizePreservedUuids([u1.uuid, thinking.uuid, callA.uuid], byEntryId),
    {
      ok: true,
      entryIds: [u1.uuid, thinking.uuid, callA.uuid, resultA.uuid],
      completionEntryIds: [resultA.uuid],
    },
  );
  // Likewise excluding a thinking sibling while keeping a pair is legal.
  assert.deepEqual(
    normalizePreservedUuids([u1.uuid, callA.uuid, resultA.uuid], byEntryId),
    {
      ok: true,
      entryIds: [u1.uuid, callA.uuid, resultA.uuid],
      completionEntryIds: [],
    },
  );
});

// --- rejections ------------------------------------------------------------

test("reject: duplicated uuid, with the clobbering mechanism in the reason", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const normalized = normalizePreservedUuids(
    [u1.uuid, u1.uuid],
    entriesById([u1]),
  );
  assert.equal(normalized.ok, false);
  assert.match((normalized as { reason: string }).reason, /duplicated uuid/);
  assert.match((normalized as { reason: string }).reason, /clobbers/);
});

test("reject: a uuid naming no file entry", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const strangerId = newEntryId();
  const normalized = normalizePreservedUuids(
    [u1.uuid, strangerId],
    entriesById([u1]),
  );
  assert.equal(normalized.ok, false);
  assert.match(
    (normalized as { reason: string }).reason,
    /names no earlier entry/,
  );
});

test("reject: a call with no tool_result anywhere in the file (killed turn, p20; see file comment)", () => {
  const sessionId = newSessionId();
  const u1 = userEntry({ sessionId });
  const call = callEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: "msg_1",
    callId: "toolu_1",
  });
  const normalized = normalizePreservedUuids(
    [u1.uuid, call.uuid],
    entriesById([u1, call]),
  );
  assert.equal(normalized.ok, false);
  assert.match(
    (normalized as { reason: string }).reason,
    /no tool_result anywhere in the file/,
  );
});

test("reject: a result whose call entry is missing from the file", () => {
  const sessionId = newSessionId();
  const phantomCall = callEntry({
    sessionId,
    apiMessageId: "msg_1",
    callId: "toolu_1",
  });
  const orphan = resultEntry(phantomCall, { sessionId });
  const normalized = normalizePreservedUuids(
    [orphan.uuid],
    entriesById([orphan]),
  );
  assert.equal(normalized.ok, false);
  assert.match(
    (normalized as { reason: string }).reason,
    /no call entry in the file/,
  );
});

test("reject: a list keeping only thinking entries of a group (p19; see file comment)", () => {
  const sessionId = newSessionId();
  const messageId = "msg_think";
  const u1 = userEntry({ sessionId });
  const thinking = thinkingEntry({
    parentUuid: u1.uuid,
    sessionId,
    apiMessageId: messageId,
  });
  const text = assistantEntry({
    parentUuid: thinking.uuid,
    sessionId,
    apiMessageId: messageId,
  });
  const normalized = normalizePreservedUuids(
    [u1.uuid, thinking.uuid],
    entriesById([u1, thinking, text]),
  );
  assert.equal(normalized.ok, false);
  assert.match((normalized as { reason: string }).reason, /thinking-only/);
  // Keeping a non-thinking sibling makes the group legal.
  assert.deepEqual(
    normalizePreservedUuids(
      [u1.uuid, thinking.uuid, text.uuid],
      entriesById([u1, thinking, text]),
    ),
    {
      ok: true,
      entryIds: [u1.uuid, thinking.uuid, text.uuid],
      completionEntryIds: [],
    },
  );
});

test("buildBoundaryEntries with summary, anchor summary (up_to shape)", () => {
  const sessionId = newSessionId();
  const entryIds = [newEntryId(), newEntryId()];
  const leafId = newEntryId();
  const { entries, response } = buildBoundaryEntries({
    sessionId,
    cwd: "/work",
    entryIds,
    summaryText: "the summary",
    logicalParentUuid: leafId,
    version: "2.2.7",
    preTokens: 12345,
  });
  assert.equal(entries.length, 2);
  const [boundary, summary] = entries as [SessionEntry, SessionEntry];
  assert.equal(boundary.type, "system");
  assert.equal(boundary.subtype, "compact_boundary");
  assert.equal(boundary.parentUuid, null);
  assert.equal(boundary.logicalParentUuid, leafId);
  assert.equal(boundary.uuid, response.boundaryEntryId);
  assert.equal(boundary.sessionId, sessionId);
  assert.equal(boundary.cwd, "/work");
  const metadata = boundary.compactMetadata as {
    trigger: string;
    preservedMessages: {
      anchorUuid: UUID;
      uuids: UUID[];
      allUuids: UUID[];
    };
  };
  assert.equal(metadata.trigger, "manual");
  assert.equal(boundary.version, "2.2.7");
  assert.equal(
    (boundary.compactMetadata as { preTokens: number }).preTokens,
    12345,
  );
  assert.equal(metadata.preservedMessages.anchorUuid, response.summaryEntryId);
  assert.deepEqual(metadata.preservedMessages.uuids, entryIds);
  assert.deepEqual(metadata.preservedMessages.allUuids, entryIds);
  assert.equal(summary.type, "user");
  assert.equal(summary.uuid, response.summaryEntryId);
  assert.equal(summary.parentUuid, response.boundaryEntryId);
  assert.equal(summary.isCompactSummary, true);
  assert.deepEqual(summary.message, { role: "user", content: "the summary" });
});

test("buildBoundaryEntries without summary writes only the boundary", () => {
  const { entries, response } = buildBoundaryEntries({
    sessionId: newSessionId(),
    cwd: "/work",
    entryIds: [newEntryId()],
    logicalParentUuid: null,
    version: undefined,
    preTokens: 0,
  });
  assert.equal(entries.length, 1);
  // An unobserved version falls back to the recipe's proven constant.
  assert.equal(entries[0]!.version, "2.1.211");
  assert.equal(response.summaryEntryId, undefined);
  const metadata = entries[0]!.compactMetadata as {
    preservedMessages: { anchorUuid: UUID };
  };
  assert.equal(metadata.preservedMessages.anchorUuid, response.boundaryEntryId);
});

test("appendSessionEntries round-trips through readSessionEntries", () => {
  const file = join(mkdtempSync(join(tmpdir(), "clauctl-sf-")), "s.jsonl");
  const existing = { uuid: newEntryId(), type: "user" };
  writeFileSync(file, `${JSON.stringify(existing)}\n`);
  const { entries } = buildBoundaryEntries({
    sessionId: newSessionId(),
    cwd: "/work",
    entryIds: [existing.uuid],
    summaryText: "s",
    logicalParentUuid: existing.uuid,
    version: undefined,
    preTokens: 0,
  });
  appendSessionEntries(file, entries);
  assert.deepEqual(readSessionEntries(file), [existing, ...entries]);
});
