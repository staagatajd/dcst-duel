const { test } = require("node:test");
const assert = require("node:assert/strict");
require("tsx/cjs");
const { createConnectionLimiter, resolveClientIp } = require("../src/connection-limit.ts");

test("connection attempts share a per-peer budget and recover after the window", () => {
  const allow = createConnectionLimiter();
  for (let i = 0; i < 120; i++) assert.equal(allow("127.0.0.1", i), true);
  assert.equal(allow("::ffff:127.0.0.1", 120), false);
  assert.equal(allow("127.0.0.2", 120), true);
  assert.equal(allow("127.0.0.1", 60_000), true);
});

test("different forwarded IPs have separate connection budgets", () => {
  const allow = createConnectionLimiter();
  const firstClient = { address: "127.0.0.1", headers: { "x-forwarded-for": "192.0.2.1" } };
  const secondClient = { address: "127.0.0.1", headers: { "x-forwarded-for": "2001:db8::2" } };
  const firstIp = resolveClientIp(firstClient, "1");
  const secondIp = resolveClientIp(secondClient, "1");

  for (let i = 0; i < 120; i++) assert.equal(allow(firstIp, i), true);
  assert.equal(allow(firstIp, 120), false);
  assert.equal(allow(secondIp, 120), true);
});

test("a missing forwarded header falls back to the socket address", () => {
  assert.equal(resolveClientIp({ address: "127.0.0.1", headers: {} }, "1"), "127.0.0.1");
});

test("an invalid first forwarded address falls back to the socket address", () => {
  const handshake = { address: "127.0.0.1", headers: { "x-forwarded-for": "invalid, 192.0.2.1" } };
  assert.equal(resolveClientIp(handshake, "1"), handshake.address);
});

test("the forwarded header is ignored unless TRUST_PROXY is enabled", () => {
  const handshake = { address: "127.0.0.1", headers: { "x-forwarded-for": "192.0.2.1" } };
  assert.equal(resolveClientIp(handshake, undefined), handshake.address);
  assert.equal(resolveClientIp(handshake, "false"), handshake.address);
});

test("only the first forwarded address is used and whitespace is trimmed", () => {
  const handshake = { address: "127.0.0.1", headers: { "x-forwarded-for": "  2001:db8::2 , 192.0.2.1" } };
  assert.equal(resolveClientIp(handshake, "true"), "2001:db8::2");
});
