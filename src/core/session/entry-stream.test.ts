import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdtempSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canonicalizeEntries, SessionLogFollower } from "./entry-stream.ts";
import { assistantEntry, userEntry } from "./entry-fixtures.ts";
import type { MalformedLine, ParsedEntry, SessionEntry } from "./file.ts";

const jsonl = (entries: readonly SessionEntry[]): string =>
  entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");

function tempFile(entries: readonly SessionEntry[], suffix = ""): string {
  const file = join(mkdtempSync(join(tmpdir(), "clauctl-es-")), "s.jsonl");
  writeFileSync(file, jsonl(entries) + suffix);
  return file;
}

test("canonicalizeEntries preserves order and payloads of unique entries", () => {
  const entries: SessionEntry[] = [
    userEntry({ custom: { nested: true } }),
    { type: "summary" },
    assistantEntry(),
  ];
  assert.deepEqual(canonicalizeEntries(entries), entries);
});

test("canonicalizeEntries keeps the first occurrence, ignoring a changed later copy", () => {
  const duplicatedId = newEntryId();
  const originalEntry = userEntry({
    uuid: duplicatedId,
    toolUseResult: "original",
  });
  const laterCopy = { ...originalEntry, toolUseResult: "mutated" };
  const unrelatedEntry = assistantEntry();
  assert.deepEqual(
    canonicalizeEntries([originalEntry, laterCopy, unrelatedEntry]),
    [originalEntry, unrelatedEntry],
  );
});

test("canonicalizeEntries retains every uuid-less occurrence in position", () => {
  const firstEntry = userEntry();
  const uuidlessEntry = { type: "summary" };
  const entries = [
    uuidlessEntry,
    firstEntry,
    uuidlessEntry,
    { ...firstEntry },
    uuidlessEntry,
  ];
  assert.deepEqual(canonicalizeEntries(entries), [
    uuidlessEntry,
    firstEntry,
    uuidlessEntry,
    uuidlessEntry,
  ]);
});

test("canonicalizeEntries treats a non-string uuid field like a uuid-less entry", () => {
  const numericUuidEntry = {
    uuid: 42,
    type: "user",
  } as unknown as SessionEntry;
  assert.deepEqual(
    canonicalizeEntries([numericUuidEntry, { ...numericUuidEntry }]),
    [numericUuidEntry, { ...numericUuidEntry }],
  );
});

test("canonicalizeEntries since starts output after the cursor's first occurrence", () => {
  const cursorId = newEntryId();
  const entryBeforeCursor = userEntry();
  const uuidlessEntryBeforeCursor = { type: "summary" };
  const cursorEntry = assistantEntry({ uuid: cursorId });
  const uuidlessEntryAfterCursor = { type: "summary", when: "after" };
  const entryAfterCursor = userEntry();
  assert.deepEqual(
    canonicalizeEntries(
      [
        uuidlessEntryBeforeCursor,
        entryBeforeCursor,
        cursorEntry,
        uuidlessEntryAfterCursor,
        entryAfterCursor,
      ],
      cursorId,
    ),
    [uuidlessEntryAfterCursor, entryAfterCursor],
  );
});

test("canonicalizeEntries since cannot be bypassed by a post-cursor duplicate", () => {
  const cursorId = newEntryId();
  const entryBeforeCursor = userEntry({ payload: "history" });
  const duplicateAfterCursor = { ...entryBeforeCursor, payload: "mutated" };
  const entryAfterCursor = assistantEntry();
  assert.deepEqual(
    canonicalizeEntries(
      [
        entryBeforeCursor,
        userEntry({ uuid: cursorId }),
        duplicateAfterCursor,
        entryAfterCursor,
      ],
      cursorId,
    ),
    [entryAfterCursor],
  );
});

test("canonicalizeEntries since equal to the newest uuid yields no output", () => {
  const cursorId = newEntryId();
  assert.deepEqual(
    canonicalizeEntries([{ uuid: newEntryId() }, { uuid: cursorId }], cursorId),
    [],
  );
});

test("canonicalizeEntries throws on a missing cursor", () => {
  const absentId = newEntryId();
  assert.throws(
    () => canonicalizeEntries([{ uuid: newEntryId() }], absentId),
    new RegExp(`since cursor ${absentId} does not match any entry`),
  );
});

test("canonicalizeEntries only honors the cursor's FIRST occurrence position", () => {
  // The cursor's first occurrence sets the slice point; a later duplicate of
  // the cursor is an ordinary suppressed duplicate, not a second slice.
  const cursorId = newEntryId();
  const entryAfterCursor = userEntry();
  assert.deepEqual(
    canonicalizeEntries(
      [{ uuid: cursorId }, entryAfterCursor, { uuid: cursorId, mutated: true }],
      cursorId,
    ),
    [entryAfterCursor],
  );
});

/** A follower whose callbacks record into arrays; `followerFailure` is its
 *  whenFailed() promise so tests await the failure, not a clock. */
function recordingFollower(file: string): {
  follower: SessionLogFollower;
  parsedEntries: ParsedEntry[];
  malformedLines: MalformedLine[];
  followerFailure: Promise<Error>;
} {
  const parsedEntries: ParsedEntry[] = [];
  const malformedLines: MalformedLine[] = [];
  const reportedErrors: Error[] = [];
  const follower = new SessionLogFollower(
    file,
    (entry) => parsedEntries.push(entry),
    (line) => malformedLines.push(line),
    (error) => reportedErrors.push(error),
  );
  const followerFailure = follower.whenFailed().then((error) => {
    assert.deepEqual(reportedErrors, [error]);
    return error;
  });
  return { follower, parsedEntries, malformedLines, followerFailure };
}

test("follower scans the extent synchronously in start, then follows appends with file byte ranges", async () => {
  const firstEntry = userEntry();
  const secondEntry = assistantEntry();
  const file = tempFile([firstEntry]);
  const { follower, parsedEntries } = recordingFollower(file);
  try {
    follower.start();
    assert.deepEqual(parsedEntries, [
      {
        entry: firstEntry,
        range: { offset: 0, length: jsonl([firstEntry]).length },
      },
    ]);
    const quiet = follower.whenQuiet(50);
    appendFileSync(file, jsonl([secondEntry]));
    await quiet;
    assert.deepEqual(parsedEntries[1], {
      entry: secondEntry,
      range: {
        offset: jsonl([firstEntry]).length,
        length: jsonl([secondEntry]).length,
      },
    });
    assert.equal(follower.failure, undefined);
  } finally {
    follower.close();
  }
});

test("follower reports a malformed line's range, skips it, and keeps following", async () => {
  const firstEntry = userEntry();
  const secondEntry = assistantEntry();
  const file = tempFile([firstEntry], "malformed\n");
  const { follower, parsedEntries, malformedLines } = recordingFollower(file);
  try {
    follower.start();
    assert.deepEqual(malformedLines, [
      {
        range: { offset: jsonl([firstEntry]).length, length: 10 },
        lineNumber: 2,
        reason: "not-json",
      },
    ]);
    const quiet = follower.whenQuiet(50);
    appendFileSync(file, jsonl([secondEntry]));
    await quiet;
    assert.deepEqual(
      parsedEntries.map((parsedEntry) => parsedEntry.entry),
      [firstEntry, secondEntry],
    );
    assert.equal(follower.failure, undefined);
  } finally {
    follower.close();
  }
});

test("follower fails on truncation; drain throws the failure", async () => {
  const entries = [
    { uuid: newEntryId(), type: "user", padding: "x".repeat(200) },
    assistantEntry(),
  ];
  const file = tempFile(entries);
  const { follower, followerFailure } = recordingFollower(file);
  try {
    follower.start();
    writeFileSync(file, jsonl([entries[0]!]));
    assert.throws(
      () => follower.drain(),
      /truncated below the consumed byte extent/,
    );
    assert.match((await followerFailure).message, /truncated below/);
    assert.equal(follower.failure, await followerFailure);
    // No-op once closed.
    follower.drain();
  } finally {
    follower.close();
  }
});

test("follower fails when the path is removed (rename away); whenFailed resolves", async () => {
  const file = tempFile([userEntry()]);
  const { follower, followerFailure } = recordingFollower(file);
  try {
    follower.start();
    renameSync(file, `${file}.rotated`);
    assert.match((await followerFailure).message, /no longer exists/);
  } finally {
    follower.close();
  }
});

// The timeout bounds the failure mode: a follower that misses the
// replacement goes silent rather than failing. Closing it on abort releases
// its watch, so a regression fails the run instead of hanging it.
test(
  "follower fails on replacement (rename over the path)",
  { timeout: 5_000 },
  async (t) => {
    const file = tempFile([userEntry()]);
    const { follower, followerFailure } = recordingFollower(file);
    t.signal.addEventListener("abort", () => follower.close());
    try {
      follower.start();
      const replacement = `${file}.tmp`;
      writeFileSync(replacement, jsonl([userEntry()]));
      renameSync(replacement, file);
      appendFileSync(file, jsonl([assistantEntry()]));
      assert.match((await followerFailure).message, /replaced/);
    } finally {
      follower.close();
    }
  },
);

test("follower whenQuiet restarts its window on each read that yields bytes", async () => {
  const file = tempFile([userEntry()]);
  const { follower, parsedEntries } = recordingFollower(file);
  try {
    follower.start();
    const quiet = follower.whenQuiet(80);
    // A drain inside the window delivers bytes, so quiet cannot have
    // resolved before the entry it delivers is parsed.
    appendFileSync(file, jsonl([assistantEntry()]));
    follower.drain();
    assert.equal(parsedEntries.length, 2);
    await quiet;
    assert.equal(parsedEntries.length, 2);
  } finally {
    follower.close();
  }
});

test("follower start throws on a missing file; whenQuiet resolves on close", async () => {
  const missing = join(mkdtempSync(join(tmpdir(), "clauctl-es-")), "no.jsonl");
  const { follower } = recordingFollower(missing);
  assert.throws(() => follower.start(), /ENOENT/);
  const { follower: open } = recordingFollower(
    tempFile([{ uuid: newEntryId() }]),
  );
  open.start();
  const quiet = open.whenQuiet(10_000);
  open.close();
  await quiet;
});
