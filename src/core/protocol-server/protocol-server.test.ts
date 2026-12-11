import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startProtocolServer } from "./protocol-server.ts";

test("a client that closes with the hello unread does not crash the server", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clauctl-protocol-server-"));
  const server = startProtocolServer(join(dir, "socket"), () =>
    Promise.resolve(undefined),
  );
  try {
    await once(server, "listening");
    const serverConnection = once(server, "connection") as Promise<[Socket]>;
    const client = connect(join(dir, "socket"));
    const [serverSocket] = await serverConnection;
    // Not `once`, which would reject on the socket's error.
    const serverClose = new Promise<boolean>((resolve) =>
      serverSocket.on("close", resolve),
    );
    // Closing a socket that holds unread data resets the connection: the
    // server's read fails with ECONNRESET.
    client.destroy();
    const hadError = await serverClose;
    assert.equal(hadError, true, "the server's socket closed on an error");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
