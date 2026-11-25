const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
require("tsx/cjs");
const { readSocketSession, watchSocketSession } = require("../src/socket-session.ts");

function socket() {
  const client = new EventEmitter();
  client.connected = true;
  client.conn = { close() {
    client.connected = false;
    client.emit("disconnect");
  } };
  client.use = (fn) => { client.middleware = fn; };
  return client;
}

test("an expired or malformed session has no usable lifetime", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const claims = (payload) => "header." + Buffer.from(JSON.stringify(payload)).toString("base64url") + ".signature";
  assert.equal(readSocketSession("bad"), undefined);
  assert.equal(readSocketSession(claims({ exp: 1, session_id: "test-session" })), undefined);
  assert.deepEqual(readSocketSession(claims({ exp: 2, session_id: "test-session" })), { expiresAt: 2000 });
});

test("connected sockets close at token expiry or when session revalidation reports revocation", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1000 });
  const expiring = socket(), revoked = socket();
  watchSocketSession(expiring, 2000, async () => false);
  watchSocketSession(revoked, 300_000, async () => true);
  t.mock.timers.tick(1000);
  assert.equal(expiring.connected, false);
  assert.equal(revoked.connected, true);
  t.mock.timers.tick(119_000);
  await Promise.resolve();
  assert.equal(revoked.connected, false);
});
