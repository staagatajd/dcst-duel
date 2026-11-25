const { test } = require("node:test");
const assert = require("node:assert/strict");
require("tsx/cjs");
const { allowsSocketOrigin, resolveClientOrigins } = require("../src/client-origins.ts");

test("production requires explicit exact client origins", () => {
  assert.throws(() => resolveClientOrigins(" , ", true), /CLIENT_ORIGINS.*production/);
  assert.throws(() => resolveClientOrigins("*", true), /exact HTTP or HTTPS/);
  assert.deepEqual(resolveClientOrigins(undefined, false), ["http://localhost:3000"]);
  assert.deepEqual(resolveClientOrigins(" https://duel.example/,https://duel.example ", true),
    ["https://duel.example"]);
});

test("socket handshakes require a configured origin or same-origin browser polling", () => {
  const origins = ["https://duel.example"];
  assert.equal(allowsSocketOrigin({ upgrade: "websocket", origin: origins[0] }, origins), true);
  assert.equal(allowsSocketOrigin({ upgrade: "websocket", origin: "https://other.example" }, origins), false);
  assert.equal(allowsSocketOrigin({ upgrade: "websocket" }, origins), false);
  assert.equal(allowsSocketOrigin({ "sec-fetch-site": "same-origin", host: "duel.example" }, origins), true);
  assert.equal(allowsSocketOrigin({ "sec-fetch-site": "cross-site", host: "duel.example" }, origins), false);
});
