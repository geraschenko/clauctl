import { newEntryId } from "../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { assistantEntry, userEntry } from "./entry-fixtures.ts";
import type { SessionEntry } from "./file.ts";
import { MessageProjector, type MessageRecord } from "./messages.ts";

function project(entries: SessionEntry[]): MessageRecord[] {
  const projector = new MessageProjector();
  return entries.flatMap((item) => projector.push(item));
}

test("user and assistant entries project to their SDK messages", () => {
  const records = project([userEntry(), assistantEntry()]);
  assert.equal(records.length, 2);
  assert.equal(records[0]!.type, "user");
  assert.equal(records[1]!.type, "assistant");
});

test("model change emits a control only on an actual change", () => {
  const records = project([
    assistantEntry({ model: "claude-fable-5" }),
    assistantEntry({ model: "claude-fable-5" }),
    assistantEntry({ model: "claude-opus-4-8" }),
  ]);
  const controls = records.filter((record) => record.type === "control");
  assert.deepEqual(
    controls.map((record) => record.control),
    [{ kind: "model_changed", from: "claude-fable-5", to: "claude-opus-4-8" }],
  );
  // The control precedes its message.
  assert.equal(records[2]!.type, "control");
  assert.equal(records[3]!.type, "assistant");
});

test("permission-mode first sighting is silent, change emits a control", () => {
  const mode = (permissionMode: string): SessionEntry => ({
    type: "permission-mode",
    permissionMode,
  });
  const records = project([mode("auto"), mode("auto"), mode("plan")]);
  assert.deepEqual(records, [
    {
      type: "control",
      control: {
        kind: "permission_mode_changed",
        from: "auto",
        to: "plan",
      },
    },
  ]);
});

test("compact_boundary projects a compaction control with uuid and metadata", () => {
  const boundaryEntryId = newEntryId();
  const records = project([
    {
      uuid: boundaryEntryId,
      type: "system",
      subtype: "compact_boundary",
      timestamp: "2026-07-29T00:00:00.000Z",
      compactMetadata: {
        trigger: "manual",
        preTokens: 12345,
        postTokens: 1200,
      },
    },
  ]);
  assert.deepEqual(records, [
    {
      type: "control",
      control: {
        kind: "compaction",
        trigger: "manual",
        preTokens: 12345,
        postTokens: 1200,
      },
      uuid: boundaryEntryId,
      timestamp: "2026-07-29T00:00:00.000Z",
    },
  ]);
});

test("malformed compactMetadata still emits the boundary fact", () => {
  const records = project([
    {
      uuid: newEntryId(),
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { trigger: 7, preTokens: "many", postTokens: "few" },
    },
  ]);
  assert.equal(records.length, 1);
  assert.deepEqual((records[0] as { control: unknown }).control, {
    kind: "compaction",
  });
});

test("queue-operation enqueue projects queued input, dequeue is silent", () => {
  const records = project([
    {
      type: "queue-operation",
      operation: "enqueue",
      content: "Also update the tests",
    },
    { type: "queue-operation", operation: "dequeue" },
  ]);
  assert.deepEqual(records, [
    {
      type: "control",
      control: { kind: "queued_input", text: "Also update the tests" },
    },
  ]);
});

test("unprojected entry kinds return no records", () => {
  const unprojectedEntries = [
    { type: "system", subtype: "init" },
    { type: "attachment", attachment: {} },
    { type: "mode", mode: "default" },
    { type: "file-history-snapshot", snapshot: {} },
    userEntry({ isMeta: true }),
    assistantEntry({ isSidechain: true }),
    { type: "user", message: { role: "user", content: "no uuid" } },
  ];
  assert.deepEqual(project(unprojectedEntries), []);
});
