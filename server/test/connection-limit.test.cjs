const { test } = require("node:test");
const assert = require("node:assert/strict");
require("tsx/cjs");
const { createConnectionLimiter } = require("../src/connection-limit.ts");

test("connection attempts share a per-peer budget and recover after the window", () => {
  const allow = createConnectionLimiter();
  for (let i = 0; i < 120; i++) assert.equal(allow("127.0.0.1", i), true);
  assert.equal(allow("::ffff:127.0.0.1", 120), false);
  assert.equal(allow("127.0.0.2", 120), true);
  assert.equal(allow("127.0.0.1", 60_000), true);
});
