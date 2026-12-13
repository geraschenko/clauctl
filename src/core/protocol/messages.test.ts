import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSetContextRequest } from "./messages.ts";

test("parseSetContextRequest accepts boundary mode with all fields", () => {
  const entryIds = [newEntryId(), newEntryId()];
  assert.deepEqual(
    parseSetContextRequest({
      type: "set-context",
      id: "r1",
      entryIds,
      summaryText: "s",
    }),
    { type: "set-context", entryIds, summaryText: "s" },
  );
});

test("parseSetContextRequest accepts bare entryIds", () => {
  const entryIds = [newEntryId()];
  assert.deepEqual(parseSetContextRequest({ entryIds }), {
    type: "set-context",
    entryIds,
  });
});

test("parseSetContextRequest accepts rewind mode (raw and viaBoundary refs)", () => {
  const entryId = newEntryId();
  const viaBoundaryId = newEntryId();
  assert.deepEqual(parseSetContextRequest({ rewindTo: { entryId } }), {
    type: "set-context",
    rewindTo: { entryId },
  });
  assert.deepEqual(
    parseSetContextRequest({
      rewindTo: { entryId, viaBoundary: viaBoundaryId },
    }),
    { type: "set-context", rewindTo: { entryId, viaBoundary: viaBoundaryId } },
  );
});

test("parseSetContextRequest accepts an empty entryIds array", () => {
  assert.deepEqual(parseSetContextRequest({ entryIds: [] }), {
    type: "set-context",
    entryIds: [],
  });
});

test("parseSetContextRequest rejects both and neither mode", () => {
  assert.throws(
    () =>
      parseSetContextRequest({
        entryIds: [newEntryId()],
        rewindTo: { entryId: newEntryId() },
      }),
    /mutually exclusive/,
  );
  assert.throws(() => parseSetContextRequest({}), /exactly one of/);
});

test("parseSetContextRequest rejects malformed fields", () => {
  assert.throws(
    () => parseSetContextRequest({ entryIds: "not-an-array" }),
    /array/,
  );
  assert.throws(
    () => parseSetContextRequest({ entryIds: ["not-a-uuid"] }),
    /must be a uuid/,
  );
  assert.throws(
    () => parseSetContextRequest({ rewindTo: "nope" }),
    /must be an \{entryId, viaBoundary\?\} object/,
  );
  assert.throws(
    () => parseSetContextRequest({ rewindTo: {} }),
    /rewindTo.entryId must be a uuid/,
  );
  assert.throws(
    () =>
      parseSetContextRequest({
        rewindTo: { entryId: newEntryId(), viaBoundary: "nope" },
      }),
    /rewindTo.viaBoundary must be a uuid/,
  );
  assert.throws(
    () => parseSetContextRequest({ entryIds: [newEntryId()], summaryText: "" }),
    /non-empty string/,
  );
  assert.throws(
    () => parseSetContextRequest({ entryIds: [newEntryId()], summaryText: 3 }),
    /non-empty string/,
  );
  assert.throws(
    () =>
      parseSetContextRequest({
        entryIds: [newEntryId()],
        append: [newEntryId()],
      }),
    /append requires rewindTo/,
  );
  assert.throws(
    () =>
      parseSetContextRequest({
        rewindTo: { entryId: newEntryId() },
        append: "x",
      }),
    /append must be an array/,
  );
  assert.throws(
    () =>
      parseSetContextRequest({
        rewindTo: { entryId: newEntryId() },
        summaryText: "s",
      }),
    /mutually exclusive/,
  );
});
