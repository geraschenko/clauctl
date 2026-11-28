// SDK expectation: `query()` with `permissionMode` unset passes no
// `--permission-mode`, so the CLI resolves `permissions.defaultMode` from
// settings itself, as `claude -p` does. daemon.ts relies on it: it leaves
// the mode unset, as native claude does.
//
// Both cases use a scratch config whose defaultMode differs from every CLI
// default; a config that leaves defaultMode unset cannot tell a resolved
// mode from a forced one.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { assertVersions, baseEnv, makeConfigDir } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SETTINGS = { permissions: { defaultMode: "acceptEdits" } };

async function initPermissionMode(
  caseName: string,
  permissionMode: Options["permissionMode"],
): Promise<string> {
  assertVersions();
  const configDir = makeConfigDir(caseName, SETTINGS);
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const liveQuery = query({
    prompt: "reply with the single word ok",
    options: {
      env: baseEnv(configDir),
      cwd,
      model: HAIKU,
      maxTurns: 1,
      ...(permissionMode !== undefined && { permissionMode }),
    },
  });
  try {
    for await (const message of liveQuery) {
      if (message.type === "system" && message.subtype === "init") {
        return message.permissionMode;
      }
    }
  } finally {
    liveQuery.close();
    rmSync(cwd, { recursive: true, force: true });
  }
  throw new Error("query ended without an init message");
}

test("unset permissionMode: the CLI resolves settings' defaultMode", async () => {
  assert.equal(
    await initPermissionMode("permission-mode-unset", undefined),
    "acceptEdits",
  );
});

test("explicit permissionMode reaches the CLI", async () => {
  assert.equal(
    await initPermissionMode("permission-mode-explicit", "acceptEdits"),
    "acceptEdits",
  );
});
