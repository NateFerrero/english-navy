import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

async function unusedPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  return port;
}

async function startServer(env) {
  const port = await unusedPort();
  const child = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${logs}`);
    try {
      await fetch(base);
      return { child, base, logs: () => logs };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  child.kill();
  throw new Error(`Server did not start: ${logs}`);
}

async function stopServer(server) {
  const exited = once(server.child, "exit");
  server.child.kill();
  await exited;
}

const dataDir = await mkdtemp(path.join(os.tmpdir(), "english-navy-local-api-"));
let server;
try {
  server = await startServer({
    DB_PROVIDER: "turso",
    AUTH_SECRET: "",
    TURSO_API_TOKEN: "",
    TURSO_PRIMARY_DB_URL: "",
    TURSO_PRIMARY_DB_AUTH_TOKEN: "",
  });
  let response = await fetch(`${server.base}/api/signup`, { method: "POST" });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /server logs/i);
  assert.match(server.logs(), /AUTH_SECRET must be at least/);
  assert.equal((await fetch(`${server.base}/api/not-a-route`)).status, 404);
  await stopServer(server);
  server = null;

  server = await startServer({
    DB_PROVIDER: "local",
    LOCAL_DATA_DIR: dataDir,
    TURSO_PRIMARY_DB_URL: "",
    TURSO_PRIMARY_DB_AUTH_TOKEN: "",
  });
  const signup = (email) => fetch(`${server.base}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "test-password", inviteCode: "0000-0000-0000" }),
  });
  response = await signup("first@example.com");
  assert.equal(response.status, 201);
  assert.equal((await response.json()).user.email, "first@example.com");
  response = await signup("second@example.com");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_INVITE_CODE");
  console.log("local API tests passed");
} finally {
  if (server) await stopServer(server);
  await rm(dataDir, { recursive: true, force: true });
}
