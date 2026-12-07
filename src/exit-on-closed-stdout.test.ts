import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const mainPath = fileURLToPath(new URL("./main.ts", import.meta.url));

test("a command whose stdout reader has gone exits quietly", async () => {
  const child = spawn(process.execPath, [mainPath, "--help"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Closing our end before the child has started makes its first write
  // fail with EPIPE.
  child.stdout.destroy();
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => (stderr += chunk));
  const [exitCode] = (await once(child, "close")) as [number | null];
  assert.equal(stderr, "");
  assert.equal(exitCode, 0);
});
