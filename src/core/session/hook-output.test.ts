import assert from "node:assert/strict";
import { test } from "node:test";
import { hookOutputOf } from "./hook-output.ts";

// Payloads as tests/sdk/hook-events/generated/ pins them.
const ids = {
  hookName: "PostToolUse:Bash",
  hookEvent: "PostToolUse",
  toolUseID: "toolu_ok",
};
const run = { command: "hook.sh", durationMs: 4 };

test("each hook_* type parses to its output kind", () => {
  const kinds = [
    { type: "hook_additional_context", content: ["CTX-PostToolUse"] },
    {
      type: "hook_success",
      content: "",
      stdout: "{}",
      stderr: "",
      exitCode: 0,
      ...run,
    },
    { type: "hook_system_message", content: "SYS-PostToolUse" },
    {
      type: "hook_non_blocking_error",
      stderr: "ERR1",
      stdout: "",
      exitCode: 1,
      ...run,
    },
    {
      type: "hook_non_blocking_error",
      stderr: "ERR2",
      stdout: "",
      exitCode: 2,
      command: "hook.sh",
    },
    {
      type: "hook_blocking_error",
      blockingError: { blockingError: "[hook.sh]: ERR2\n", command: "hook.sh" },
    },
    { type: "hook_stopped_continuation", message: "stop" },
  ].map(
    (attachment) =>
      hookOutputOf({ ...attachment, ...ids })._unsafeUnwrap()?.detail.kind,
  );
  assert.deepEqual(kinds, [
    "context",
    "stdout",
    "message",
    "error",
    "error",
    "blocked",
    "stopped",
  ]);
});

test("the blocking error's nested payload is flattened; ids keep their wire names' values", () => {
  assert.deepEqual(
    hookOutputOf({
      type: "hook_blocking_error",
      blockingError: { blockingError: "no", command: "hook.sh" },
      ...ids,
    })._unsafeUnwrap(),
    {
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseId: "toolu_ok",
      detail: { kind: "blocked", blockingError: "no", command: "hook.sh" },
    },
  );
});

test("a malformed payload of an observed hook_* type is an error naming its type", () => {
  for (const attachment of [
    { type: "hook_additional_context", content: "not lines", ...ids },
    { type: "hook_success", content: "", stdout: "", ...ids },
    { type: "hook_blocking_error", blockingError: "flat", ...ids },
    { type: "hook_system_message", content: "x", hookName: "Stop" },
  ]) {
    assert.equal(
      hookOutputOf(attachment)._unsafeUnwrapErr().type,
      attachment.type,
    );
  }
});

test("an unobserved hook_* type or a non-record is no hook output", () => {
  for (const attachment of [
    { type: "hook_cancelled", ...ids },
    "hook_success",
  ]) {
    assert.equal(hookOutputOf(attachment)._unsafeUnwrap(), undefined);
  }
});
