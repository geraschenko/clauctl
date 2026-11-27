import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { applyMutation, persistedOptionsAfter } from "./sdk-passthrough.ts";

test("reload-plugins persists added plugins after the launch set; a plain reload persists nothing", async () => {
  const current = { plugins: [{ type: "local" as const, path: "/a" }] };
  assert.deepEqual(
    await persistedOptionsAfter(
      {
        type: "reload-plugins",
        addPlugins: [{ type: "local", path: "/b" }],
      },
      current,
    ),
    {
      plugins: [
        { type: "local", path: "/a" },
        { type: "local", path: "/b" },
      ],
    },
  );
  assert.equal(
    await persistedOptionsAfter(
      { type: "reload-plugins", refuseIfBusy: true },
      current,
    ),
    undefined,
  );
});

test("set-permission-mode records the mode the CLI answers with, else the one asked for", async () => {
  const queryAnswering = (answer: { mode?: "default" } | undefined): Query =>
    ({ setPermissionMode: async () => answer }) as unknown as Query;
  const request = { type: "set-permission-mode", mode: "auto" } as const;
  assert.deepEqual(
    (await applyMutation(queryAnswering({ mode: "default" }), request))
      .appliedMutation,
    { type: "set-permission-mode", mode: "default" },
  );
  assert.deepEqual(
    (await applyMutation(queryAnswering(undefined), request)).appliedMutation,
    request,
  );
});
