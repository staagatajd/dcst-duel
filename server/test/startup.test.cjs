/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness uses tsx/cjs. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const path = require("node:path");
require("tsx/cjs");
const { startBackend, resolvePort } = require("../src/startup.ts");
const { describeError } = require("../src/errors.ts");
const waitUntil = async (condition, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error("Condition timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

async function backend(t, initialize) {
  const logs = [], errors = [];
  let startup, maintenanceCalls = 0;
  const server = http.createServer((req, res) => {
    const ready = startup?.isReady() ?? false;
    res.statusCode = req.url === "/ready" && !ready ? 503 : 200;
    res.end(req.url === "/ready" ? (ready ? "ready" : "recovering") : "alive");
  });
  t.after(async () => { const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed; });
  startup = await startBackend(server, {
    port: 0, initialize, maintain: async () => { maintenanceCalls++; }, cleanup: async () => {},
    retryMs: 25, maintenanceMs: 10,
    logger: { log: (message) => logs.push(message), error: (message) => errors.push(message) },
  });
  return { server, startup, logs, errors, maintenanceCalls: () => maintenanceCalls,
    url: `http://localhost:${server.address().port}` };
}

test("HTTP binds and logs its actual port before initialization can finish", async (t) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const b = await backend(t, () => pending);
  assert.equal(b.logs[0], `Server listening on port ${b.server.address().port}`);
  assert.equal((await fetch(b.url)).status, 200);
  assert.equal((await fetch(b.url + "/ready")).status, 503);
  assert.equal(b.startup.isReady(), false);
  assert.equal(b.maintenanceCalls(), 0);
  release(); await waitUntil(b.startup.isReady);
  assert.equal((await fetch(b.url + "/ready")).status, 200);
});

test("plain Supabase recovery errors preserve diagnostics, keep HTTP listening, and retry safely", async (t) => {
  let attempts = 0, recover = false;
  const b = await backend(t, async () => {
    attempts++;
    if (!recover) throw { message: "Could not find public.expire_waiting_rooms", code: "PGRST202", hint: "Apply migration", details: "Function missing from schema cache" };
  });
  await waitUntil(() => b.errors.length > 0);
  assert.match(b.errors[0], /expire_waiting_rooms.*PGRST202.*schema cache.*Apply migration/);
  assert.match(b.errors[0], /HTTP remains available.*matchmaking is unavailable.*Retrying/);
  assert.equal((await fetch(b.url)).status, 200);
  assert.equal((await fetch(b.url + "/ready")).status, 503);
  assert.equal(b.maintenanceCalls(), 0);
  recover = true; await waitUntil(b.startup.isReady);
  assert.ok(attempts >= 2);
  await waitUntil(() => b.maintenanceCalls() > 0);
});

test("HTTP binding errors reject startup without running initialization", async (t) => {
  const occupied = http.createServer(); occupied.listen(0); await once(occupied, "listening");
  t.after(() => occupied.close());
  const server = http.createServer(); let initialized = false; const logs = [];
  await assert.rejects(startBackend(server, {
    port: occupied.address().port,
    initialize: async () => { initialized = true; }, maintain: async () => {}, cleanup: async () => {},
    logger: { log: (m) => logs.push(m), error() {} },
  }), { code: "EADDRINUSE" });
  assert.equal(initialized, false); assert.equal(logs.length, 0);
});

test("PORT defaults to 4000, respects overrides, and rejects invalid configuration", () => {
  assert.equal(resolvePort(undefined), 4000); assert.equal(resolvePort(""), 4000);
  assert.equal(resolvePort("4000"), 4000); assert.equal(resolvePort("4100"), 4100);
  for (const value of ["invalid", "0", "-1", "4000.5", "65536"]) assert.throws(() => resolvePort(value), /PORT/);
  assert.equal(describeError(new Error("request failed")), "request failed");
  assert.equal(describeError({ message: "missing column", code: "42703", details: null, hint: null }), "missing column; code=42703");
});

test("the real index.ts entrypoint stays reachable when the room migration is missing", async (t) => {
  const probe = http.createServer(); probe.listen(0); await once(probe, "listening");
  const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ["-r", "tsx/cjs", "-r", path.join(__dirname, "fixtures/startup-db.cjs"), "src/index.ts"], {
    cwd: path.resolve(__dirname, ".."), env: { ...process.env, PORT: String(port) }, windowsHide: true,
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", (data) => { stdout += data; });
  child.stderr.on("data", (data) => { stderr += data; });
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
  });
  await waitUntil(() => stderr.includes("PGRST202") || child.exitCode !== null, 8000);
  assert.equal(child.exitCode, null, stderr);
  assert.match(stdout, new RegExp(`Server listening on port ${port}`));
  assert.match(stdout, /Cancelled stale matches: 0/);
  assert.match(stderr, /Waiting-room expiry failed.*PGRST202.*migration/);
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
  assert.equal((await fetch(`http://localhost:${port}/ready`)).status, 503);
});
