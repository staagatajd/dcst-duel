const { test } = require("node:test");
const assert = require("node:assert/strict");
Object.assign(process.env, {
  SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SECRET_KEY: "fixture",
  JUDGE0_URL: "http://127.0.0.1:1", JUDGE0_AUTH_HEADER: "X-Test-Token", JUDGE0_AUTH_TOKEN: "fixture",
});
require("tsx/cjs");
const { Decoder, MAX_SOCKET_PACKET_BYTES } = require("../src/text-socket-parser.ts");
const { compilerDiagnostic } = require("../src/compiler-output.ts");
const { readRoomCode, readRoomVisibility } = require("../src/rooms.ts");
const { readSubmission } = require("../src/submit.ts");

test("room input accepts trimmed ASCII codes and rejects non-ASCII and malformed fields", () => {
  assert.equal(readRoomCode({ roomCode: " abc123 ", ignored: true }), "ABC123");
  assert.equal(readRoomCode({ roomCode: "abc12ſ" }), undefined);
  assert.equal(readRoomCode({ roomCode: "\u00a0ABC123" }), undefined);
  assert.equal(readRoomVisibility({ visibility: "public", ignored: true }), "public");
  assert.equal(readRoomVisibility({ visibility: null }).message, "Invalid room visibility");
});

test("submission input strips extra properties and rejects code PostgreSQL cannot represent", () => {
  const submission = { roundId: "round", roundNumber: 1, language: "python", code: "print('🙂')" };
  assert.deepEqual(readSubmission({ ...submission, memory_limit: 0 }), submission);
  assert.equal(readSubmission({ ...submission, code: "pass\0" }), undefined);
  assert.equal(readSubmission({ ...submission, code: "pass\uD800" }), undefined);
  assert.equal(readSubmission({ ...submission, code: "a".repeat(20_001) }), undefined);
  assert.ok(Buffer.byteLength(JSON.stringify({ ...submission, code: "\u0001".repeat(20_000) })) <
    MAX_SOCKET_PACKET_BYTES);
});

test("the socket parser allows text and rejects binary input", () => {
  const parser = new Decoder();
  let event;
  parser.on("decoded", (packet) => { event = packet.data[0]; });
  parser.add('2["rooms:get"]');
  assert.equal(event, "rooms:get");
  assert.throws(() => parser.add(Buffer.from("fixture")), /Binary socket events/);
});

test("compiler diagnostics contain useful error lines without internal paths or traces", () => {
  assert.equal(compilerDiagnostic([
    "/job/private/main.c:12:3: error: cannot open '/job/private/header.h'",
    "internal helper: /job/private/sandbox",
    "  12 | example();",
  ].join("\n")), "Line 12: cannot open [file]");
  assert.equal(compilerDiagnostic('  File "C:\\judge\\main.py", line 2\nSyntaxError: invalid syntax'),
    "Line 2\ninvalid syntax");
});
