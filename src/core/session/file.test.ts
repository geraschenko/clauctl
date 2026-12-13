import { newEntryId, newSessionId } from "../ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LineReader } from "line-follower";
import { err, ok, type Result } from "neverthrow";
import { userEntry } from "./entry-fixtures.ts";
import {
  entriesById,
  entryOrThrow,
  entryToSessionMessage,
  projectKey,
  queuedCommandPrompt,
  queuedCommandSourceEntryId,
  readEntriesAt,
  readSessionEntries,
  parseEntryLine,
  sessionFilePath,
  type MalformedLine,
  type ParsedEntry,
  type SessionEntry,
} from "./file.ts";

/** LineReader + parseEntryLine, the follower's incremental parse. */
function entryParser(): {
  push: (chunk: Buffer) => Result<ParsedEntry, MalformedLine>[];
} {
  const lineReader = new LineReader();
  return {
    push: (chunk) =>
      lineReader.push(chunk).flatMap((line) => parseEntryLine(line) ?? []),
  };
}

test("queuedCommandPrompt/SourceUuid read string and block-form attachments alike", () => {
  const sourceEntryId = newEntryId();
  const queuedCommandEntry = (prompt: unknown): SessionEntry => ({
    type: "attachment",
    uuid: newEntryId(),
    attachment: {
      type: "queued_command",
      prompt,
      source_uuid: sourceEntryId,
    },
  });
  const stringPromptEntry = queuedCommandEntry("also say QUEUED");
  assert.equal(queuedCommandPrompt(stringPromptEntry), "also say QUEUED");
  assert.equal(queuedCommandSourceEntryId(stringPromptEntry), sourceEntryId);
  const blockPromptEntry = queuedCommandEntry([
    { type: "text", text: "first block" },
    { type: "image", source: {} },
    { type: "text", text: "second block" },
  ]);
  assert.equal(
    queuedCommandPrompt(blockPromptEntry),
    "first block\nsecond block",
  );
  assert.equal(queuedCommandSourceEntryId(blockPromptEntry), sourceEntryId);
  const numericPromptEntry = queuedCommandEntry(42);
  assert.equal(queuedCommandPrompt(numericPromptEntry), undefined);
  assert.equal(queuedCommandSourceEntryId(numericPromptEntry), undefined);
  assert.equal(queuedCommandPrompt(userEntry()), undefined);
});

test("projectKey replaces every non-alphanumeric character", () => {
  assert.equal(projectKey("/home/user/my_repo.git"), "-home-user-my-repo-git");
});

test("sessionFilePath composes configDir, projectKey, and session id", () => {
  const sessionId = newSessionId();
  assert.equal(
    sessionFilePath("/cfg", "/work/repo", sessionId),
    `/cfg/projects/-work-repo/${sessionId}.jsonl`,
  );
});

test("readSessionEntries preserves order and unknown fields, skips a torn tail", () => {
  const file = join(mkdtempSync(join(tmpdir(), "clauctl-sf-")), "s.jsonl");
  const firstEntry = {
    uuid: newEntryId(),
    type: "user",
    custom: { nested: true },
  };
  const secondEntry = { uuid: newEntryId(), type: "assistant" };
  writeFileSync(
    file,
    `${JSON.stringify(firstEntry)}\n${JSON.stringify(secondEntry)}\n{"uuid":"torn`,
  );
  assert.deepEqual(readSessionEntries(file), [firstEntry, secondEntry]);
});

test("readSessionEntries throws on malformed non-final lines and non-object values", () => {
  const dir = mkdtempSync(join(tmpdir(), "clauctl-sf-"));
  const entry = { uuid: newEntryId(), type: "user" };

  const tornMiddle = join(dir, "torn-middle.jsonl");
  writeFileSync(tornMiddle, `{"uuid":"torn\n${JSON.stringify(entry)}\n`);
  assert.throws(
    () => readSessionEntries(tornMiddle),
    /malformed session file line/,
  );

  // A terminated final line cannot be a torn append (the newline landed, so
  // the whole record did); malformed there is corruption too.
  const terminatedTail = join(dir, "terminated-tail.jsonl");
  writeFileSync(terminatedTail, `${JSON.stringify(entry)}\nmalformed\n`);
  assert.throws(
    () => readSessionEntries(terminatedTail),
    /malformed session file line/,
  );

  const nonObject = join(dir, "non-object.jsonl");
  writeFileSync(nonObject, `null\n${JSON.stringify(entry)}\n`);
  assert.throws(() => readSessionEntries(nonObject), /not an object/);
});

test("parseEntryLine yields multiple entries from one chunk with their byte ranges", () => {
  const parser = entryParser();
  const firstEntry = { uuid: newEntryId(), type: "user", text: "héllo → 🚀" };
  const secondEntry = { type: "summary", note: "no uuid" };
  const aLine = `${JSON.stringify(firstEntry)}\n`;
  const bLine = `${JSON.stringify(secondEntry)}\r\n`;
  const aLength = Buffer.byteLength(aLine);
  assert.deepEqual(parser.push(Buffer.from(aLine + bLine)), [
    ok({ entry: firstEntry, range: { offset: 0, length: aLength } }),
    ok({
      entry: secondEntry,
      range: { offset: aLength, length: Buffer.byteLength(bLine) },
    }),
  ]);
});

test("parseEntryLine ranges skip blank lines and span a line torn across pushes", () => {
  const parser = entryParser();
  const firstEntry = { uuid: newEntryId(), type: "user" };
  const secondEntry = { uuid: newEntryId(), type: "assistant" };
  const aLine = `${JSON.stringify(firstEntry)}\n`;
  const bLine = `${JSON.stringify(secondEntry)}\n`;
  const bStart = aLine.length + 1;
  const first = Buffer.from(`${aLine}\n${bLine.slice(0, 5)}`);
  assert.deepEqual(parser.push(first), [
    ok({ entry: firstEntry, range: { offset: 0, length: aLine.length } }),
  ]);
  assert.deepEqual(parser.push(Buffer.from(bLine.slice(5))), [
    ok({ entry: secondEntry, range: { offset: bStart, length: bLine.length } }),
  ]);
});

test("parseEntryLine counts blank lines toward error line numbers", () => {
  const parser = entryParser();
  const entry = { uuid: newEntryId() };
  const firstChunk = `${JSON.stringify(entry)}\n\n`;
  const range = { offset: 0, length: firstChunk.length - 1 };
  assert.deepEqual(parser.push(Buffer.from(firstChunk)), [
    ok({ entry, range }),
  ]);
  const malformed = {
    range: { offset: firstChunk.length + 4, length: 10 },
    lineNumber: 4,
    reason: "not-json",
  } as const;
  assert.deepEqual(parser.push(Buffer.from("   \nmalformed\n")), [
    err(malformed),
  ]);
  assert.throws(
    () => entryOrThrow("/s.jsonl", err(malformed)),
    /^Error: \/s\.jsonl:4: malformed session file line$/,
  );
});

test("parseEntryLine reports malformed lines in file order and keeps parsing", () => {
  const parser = entryParser();
  const entry = { uuid: newEntryId() };
  const entryLine = `${JSON.stringify(entry)}\n`;
  assert.deepEqual(parser.push(Buffer.from(`bad\n[1]\n${entryLine}`)), [
    err({ range: { offset: 0, length: 4 }, lineNumber: 1, reason: "not-json" }),
    err({
      range: { offset: 4, length: 4 },
      lineNumber: 2,
      reason: "not-object",
    }),
    ok({ entry, range: { offset: 8, length: entryLine.length } }),
  ]);
});

test("readEntriesAt reads entries by range without the rest of the file; a stale range throws", () => {
  const file = join(mkdtempSync(join(tmpdir(), "clauctl-sf-")), "s.jsonl");
  const entries = [
    { uuid: newEntryId(), type: "user", text: "🚀" },
    { uuid: newEntryId(), type: "assistant" },
    { uuid: newEntryId(), type: "user" },
  ];
  const content = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  writeFileSync(file, content);
  const ranges = entryParser()
    .push(Buffer.from(content))
    .map((line) => entryOrThrow(file, line).range);
  assert.deepEqual(readEntriesAt(file, [ranges[2]!, ranges[0]!]), [
    entries[2],
    entries[0],
  ]);
  assert.deepEqual(readEntriesAt(file, []), []);
  const stale = { offset: ranges[1]!.offset + 1, length: ranges[1]!.length };
  assert.throws(
    () => readEntriesAt(file, [stale]),
    /malformed session file line/,
  );
  const pastEnd = { offset: Buffer.byteLength(content), length: 10 };
  assert.throws(
    () => readEntriesAt(file, [pastEnd]),
    /does not hold one entry line/,
  );
});

test("entriesById keeps the first occurrence of a duplicated uuid and skips uuid-less entries", () => {
  const duplicatedId = newEntryId();
  const first = { uuid: duplicatedId, type: "user", payload: "original" };
  const rePersisted = { uuid: duplicatedId, type: "user", payload: "mutated" };
  const uuidLess = { type: "summary" };
  const other = { uuid: newEntryId(), type: "assistant" };
  const byEntryId = entriesById([first, uuidLess, rePersisted, other]);
  assert.equal(byEntryId.size, 2);
  assert.equal(byEntryId.get(duplicatedId), first);
  assert.equal(byEntryId.get(other.uuid), other);
});

test("entryToSessionMessage maps user/assistant entries and drops the rest", () => {
  const entryUuid = newEntryId();
  const sessionId = newSessionId();
  const entry = {
    uuid: entryUuid,
    parentUuid: null,
    type: "user",
    sessionId,
    message: { role: "user", content: "hi" },
    timestamp: "2026-07-18T00:00:00.000Z",
  };
  assert.deepEqual(entryToSessionMessage(entry), {
    type: "user",
    uuid: entryUuid,
    session_id: sessionId,
    message: { role: "user", content: "hi" },
    parent_tool_use_id: null,
    parent_agent_id: null,
    timestamp: "2026-07-18T00:00:00.000Z",
  });
  assert.equal(
    entryToSessionMessage({ uuid: newEntryId(), type: "system" }),
    undefined,
  );
  assert.equal(
    entryToSessionMessage({ uuid: newEntryId(), type: "user", isMeta: true }),
    undefined,
  );
  assert.equal(
    entryToSessionMessage({
      uuid: newEntryId(),
      type: "assistant",
      isSidechain: true,
    }),
    undefined,
  );
  assert.equal(entryToSessionMessage({ type: "user" }), undefined);
});
