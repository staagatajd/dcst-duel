const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// Tests never load .env or contact Supabase/Judge0.
Object.assign(process.env, {
  SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_SECRET_KEY: "test-placeholder",
  JUDGE0_URL: "http://127.0.0.1:1",
  JUDGE0_AUTH_HEADER: "X-Test-Token",
  JUDGE0_AUTH_TOKEN: "test-placeholder",
});
require("tsx/cjs");
const { supabaseAdmin } = require("../src/db.ts");
const { rooms, handleLeaveRoom, handleJoinRoom, toRoomState } = require("../src/rooms.ts");
const { endMatch } = require("../src/finish.ts");
const { handleSubmitCode } = require("../src/submit.ts");
const { MATCH_TIME_LIMIT_SECONDS, handleRematch, handleStartMatch } = require("../src/match.ts");
const { captureMatchDeadline, remainingMatchMs } = require("../../lib/match-clock.ts");

let room, io, host, guest, events, retries, rpcCalls, query, rpc;
const originalSetTimeout = global.setTimeout;
const originalClearTimeout = global.clearTimeout;
const originalError = console.error;
const originalFetch = global.fetch;

function storedResult(args) {
  return {
    winner_id: args.p_winner_id,
    is_draw: args.p_is_draw,
    end_reason: args.p_end_reason,
    player1_id: "host",
    player2_id: "guest",
    player1_rating_after: args.p_is_draw ? 1000 : 1016,
    player2_rating_after: args.p_is_draw ? 1000 : 984,
    player1_rating_change: args.p_is_draw ? 0 : 16,
    player2_rating_change: args.p_is_draw ? 0 : -16,
  };
}

beforeEach(() => {
  rooms.clear();
  events = [];
  retries = [];
  rpcCalls = [];
  global.fetch = async (url) => {
    assert.ok(String(url).startsWith("http://127.0.0.1:1/submissions?"));
    return new Response(JSON.stringify({ status: { id: 3 }, compile_output: null }));
  };
  global.setTimeout = (callback) => { retries.push(callback); return callback; };
  global.clearTimeout = () => {};
  console.error = () => {};
  const socket = (id) => ({
    id, connected: true, data: { userId: id, username: id },
    emit: (event, data) => events.push({ target: id, event, data }),
    leave() {}, join() {},
  });
  host = socket("host");
  guest = socket("guest");
  io = {
    sockets: { sockets: new Map([["host", host], ["guest", guest]]) },
    to: (target) => ({ emit: (event, data) => events.push({ target, event, data }) }),
  };
  room = {
    roomCode: "ABCDEF", hostUserId: "host", status: "playing",
    players: [host, guest].map((s) => ({ userId: s.id, username: s.id, socketId: s.id })),
    matchId: "match", problemId: "problem",
    endsAt: Date.now() + (MATCH_TIME_LIMIT_SECONDS - 5) * 1000,
  };
  rooms.set(room.roomCode, room);
  query = async (table, request) => {
    if (table === "problem_test_cases") return { data: [{ input: "", expected_output: "", is_sample: true }], count: 5, error: null };
    if (table === "problems") {
      if (request.columns === "id") return { data: [{ id: "problem" }, { id: "next-problem" }], error: null };
      return { data: { title: "Test problem", description: "Test", time_limit_ms: 1000 }, error: null };
    }
    if (table === "matches" && request.operation === "insert") return { data: { id: "rematch" }, error: null };
    return { data: [], error: null };
  };
  supabaseAdmin.from = (table) => {
    const request = { table, operation: "select" };
    const builder = {
      select(columns) { request.columns = columns; return builder; },
      eq(key, value) { request[key] = value; return builder; },
      single() { return builder; },
      insert(value) { request.operation = "insert"; request.value = value; return builder; },
      delete() { request.operation = "delete"; return builder; },
      then(resolve, reject) { return Promise.resolve().then(() => query(table, request)).then(resolve, reject); },
    };
    return builder;
  };
  rpc = async (args) => ({ data: storedResult(args), error: null });
  supabaseAdmin.rpc = async (_name, args) => { rpcCalls.push(args); return rpc(args); };
});

afterEach(() => {
  global.setTimeout = originalSetTimeout;
  global.clearTimeout = originalClearTimeout;
  global.fetch = originalFetch;
  console.error = originalError;
  rooms.clear();
});

const results = () => events.filter((e) => e.event === "match-finished");
const flush = () => new Promise(setImmediate);

test("accepted win sends private results with the non-submitter's real total", async () => {
  await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  assert.equal(results().length, 2);
  assert.equal(results()[0].data.outcome, "win");
  assert.equal(results()[1].data.outcome, "loss");
  assert.deepEqual(results()[1].data.yourBest, { passed: 0, total: 5 });
  assert.deepEqual(Object.keys(results()[0].data).sort(), ["outcome", "reason", "ratingBefore", "ratingAfter", "ratingChange", "opponentUsername", "opponentRating", "yourBest", "opponentBest"].sort());
  assert.equal(room.status, "ready");
  assert.equal(room.matchId, undefined);
});

test("time-up query errors retry and keep competing ending events locked out", async () => {
  const normalQuery = query;
  query = async () => ({ error: { message: "Temporary database error" } });
  await endMatch(io, room, { type: "time_up" });
  assert.equal(room.ending, true);
  assert.equal(retries.length, 1);
  await endMatch(io, room, { type: "accepted", winnerUserId: "guest" });
  assert.equal(rpcCalls.length, 0);
  query = normalQuery;
  retries.shift()();
  await flush();
  assert.equal(rpcCalls[0].p_end_reason, "time_up");
  assert.equal(rpcCalls[0].p_rated, false);
  assert.equal(room.status, "ready");
});

test("thrown database failures also schedule a retry", async () => {
  query = async () => { throw new Error("Connection lost"); };
  await endMatch(io, room, { type: "time_up" });
  assert.equal(retries.length, 1);
  assert.equal(room.ending, true);
});

for (const leaver of ["host", "guest"]) {
  test(`${leaver} leave waits for a successful forfeit retry before room cleanup`, async () => {
    room.endsAt = Date.now() + (MATCH_TIME_LIMIT_SECONDS - 70) * 1000;
    rpc = async () => ({ error: { message: "Temporary RPC failure" } });
    await handleLeaveRoom(io, leaver === "host" ? host : guest);
    assert.equal(rooms.has(room.roomCode), true);
    assert.equal(room.players.length, 2);
    assert.equal(room.status, "playing");
    rpc = async (args) => ({ data: storedResult(args), error: null });
    retries.shift()();
    await flush();
    assert.equal(rpcCalls[1].p_end_reason, "forfeit");
    assert.equal(rpcCalls[1].p_winner_id, leaver === "host" ? "guest" : "host");
    assert.equal(results().length, 1);
    assert.notEqual(results()[0].target, leaver);
    if (leaver === "host") assert.equal(rooms.has(room.roomCode), false);
    else assert.equal(room.status, "waiting");
  });
}

test("early cancellation uses leave time even if the database returns after 60 seconds", async () => {
  const now = Date.now;
  const base = now();
  room.endsAt = base + (MATCH_TIME_LIMIT_SECONDS - 59) * 1000;
  rpc = async () => ({ error: { message: "Temporary RPC failure" } });
  try {
    Date.now = () => base;
    await handleLeaveRoom(io, guest);
    Date.now = () => base + 10000;
    rpc = async (args) => ({ data: storedResult(args), error: null });
    retries.shift()();
    await flush();
    assert.equal(rpcCalls[1].p_end_reason, "cancelled");
    assert.equal(rpcCalls[1].p_rated, false);
  } finally { Date.now = now; }
});

test("lost RPC response recovers the saved result and still notifies players", async () => {
  rpc = async () => ({ data: null, error: null });
  const normalQuery = query;
  query = async (table, request) => table === "matches"
    ? { data: { status: "finished", ...storedResult({ p_winner_id: "host", p_is_draw: false, p_end_reason: "accepted" }) }, error: null }
    : normalQuery(table, request);
  await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  assert.equal(results().length, 2);
  assert.equal(room.status, "ready");
});

test("leave during completion is queued and cannot change the accepted winner", async () => {
  let release;
  rpc = (args) => new Promise((resolve) => { release = () => resolve({ data: storedResult(args), error: null }); });
  const finishing = endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  await flush();
  await handleLeaveRoom(io, guest);
  assert.equal(room.players.length, 2);
  release();
  await finishing;
  assert.equal(rpcCalls.length, 1);
  assert.equal(results()[0].data.reason, "accepted");
  assert.equal(room.status, "waiting");
});

test("an old submission cannot end a rematch while its database save is pending", async () => {
  const normalQuery = query;
  query = async (table, request) => {
    if (request.operation === "insert") {
      assert.equal(request.value.match_id, "match");
      room.matchId = "rematch";
      return { error: null };
    }
    return normalQuery(table, request);
  };
  await handleSubmitCode(io, host, { language: "python", code: "pass" });
  assert.equal(rpcCalls.length, 0);
  assert.equal(events.some((e) => e.event === "submission-result"), false);
  assert.equal(room.matchId, "rematch");
});

test("a failed submission save cannot award a win", async () => {
  let saved = false;
  const normalQuery = query;
  query = async (table, request) => {
    if (request.operation === "insert") {
      saved = true;
      return { error: { message: "Save failed" } };
    }
    return normalQuery(table, request);
  };
  await handleSubmitCode(io, guest, { language: "python", code: "pass" });
  assert.equal(saved, true);
  assert.equal(rpcCalls.length, 0);
  assert.equal(events.some((e) => e.event === "submission-result"), false);
  assert.equal(events.some((e) => e.event === "room-error"), true);
});

test("a player cannot join a room with a match pending completion", () => {
  room.players.pop();
  const newcomer = { ...guest, data: { userId: "new", username: "new" } };
  handleJoinRoom(io, newcomer, { roomCode: room.roomCode });
  assert.equal(room.players.length, 1);
  assert.equal(room.status, "playing");
});

test("the host cannot bypass rematch consent with start-match", async () => {
  await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  await handleStartMatch(io, host);
  assert.equal(room.status, "ready");
  assert.equal(events.some((e) => e.event === "match-starting"), false);
  assert.equal(events.at(-1).data, "Both players must agree to a rematch");
});

for (const first of ["host", "guest"]) {
  test(`rematch starts once after both agree, with ${first} agreeing first`, async () => {
    await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
    await handleRematch(io, first === "host" ? host : guest);
    assert.equal(room.status, "ready");
    assert.equal(events.some((e) => e.event === "match-starting"), false);
    assert.equal(toRoomState(room).players.find((p) => p.username === first).rematchReady, true);
    assert.equal(toRoomState(room).rematchRequired, true);
    await handleRematch(io, first === "host" ? guest : host);
    assert.equal(events.filter((e) => e.event === "match-starting").length, 1);
    assert.equal(room.status, "playing");
    assert.equal(room.matchId, "rematch");
    assert.equal(room.awaitingRematch, undefined);
    assert.equal(room.rematchReady, undefined);
    await handleRematch(io, guest);
    assert.equal(events.filter((e) => e.event === "match-starting").length, 1);
  });
}

test("duplicate rematch votes cannot stand in for the opponent's consent", async () => {
  await endMatch(io, room, { type: "time_up" });
  await handleRematch(io, guest);
  await handleRematch(io, guest);
  assert.equal(room.rematchReady.size, 1);
  assert.equal(room.status, "ready");
});

test("leaving discards consent and prevents a rematch with a missing opponent", async () => {
  await endMatch(io, room, { type: "time_up" });
  await handleRematch(io, host);
  await handleLeaveRoom(io, guest);
  assert.equal(room.rematchReady, undefined);
  assert.equal(room.awaitingRematch, undefined);
  await handleRematch(io, host);
  assert.equal(events.some((e) => e.event === "match-starting"), false);
});

test("a failed rematch start resets both votes so players can try again", async () => {
  await endMatch(io, room, { type: "time_up" });
  const normalQuery = query;
  query = async (table, request) => table === "matches" && request.operation === "insert"
    ? { error: { message: "Temporary insert failure" } } : normalQuery(table, request);
  await handleRematch(io, host);
  await handleRematch(io, guest);
  assert.equal(room.status, "ready");
  assert.equal(room.awaitingRematch, true);
  assert.equal(room.rematchReady.size, 0);
  assert.equal(events.some((e) => e.event === "match-starting"), false);
});

test("both players get updated opponent ratings in results and room state", async () => {
  await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  assert.equal(results().find((e) => e.target === "host").data.opponentRating, 984);
  assert.equal(results().find((e) => e.target === "guest").data.opponentRating, 1016);
  assert.deepEqual(toRoomState(room).players.map((p) => p.rating), [1016, 984]);
  assert.equal(host.data.rating, 1016);
  assert.equal(guest.data.rating, 984);
});

test("equal positive best scores are a rated draw regardless of submission order", async () => {
  const normalQuery = query;
  query = async (table, request) => table === "submissions"
    ? { data: [
      { player_id: "guest", passed_tests: 2, total_tests: 5 },
      { player_id: "host", passed_tests: 1, total_tests: 5 },
      { player_id: "host", passed_tests: 2, total_tests: 5 },
    ], error: null } : normalQuery(table, request);
  await endMatch(io, room, { type: "time_up" });
  assert.equal(rpcCalls[0].p_is_draw, true);
  assert.equal(rpcCalls[0].p_winner_id, null);
  assert.equal(rpcCalls[0].p_rated, true);
  assert.ok(results().every((e) => e.data.outcome === "draw"));
});

test("a delayed arena mount cannot restart the match countdown", () => {
  const deadline = captureMatchDeadline(160000, 100000, 1000);
  assert.equal(remainingMatchMs(deadline, 1000), 60000);
  assert.equal(remainingMatchMs(deadline, 16000), 45000);
  assert.equal(remainingMatchMs(deadline, 71000), 0);
  // A different wall clock has no effect on the monotonic countdown.
  assert.equal(captureMatchDeadline(960000, 900000, 1000), deadline);
});


test("a rematch excludes the previous problem and increments the editor round key", async () => {
  room.roundNumber = 1;
  await endMatch(io, room, { type: "time_up" });
  assert.equal(room.lastProblemId, "problem");
  await handleRematch(io, host);
  await handleRematch(io, guest);
  assert.equal(room.problemId, "next-problem");
  assert.equal(events.find((e) => e.event === "match-starting").data.roundNumber, 2);
});

test("a rematch cannot repeat the previous problem if no alternative exists", async () => {
  await endMatch(io, room, { type: "time_up" });
  const normalQuery = query;
  query = async (table, request) => table === "problems" && request.columns === "id"
    ? { data: [{ id: "problem" }], error: null } : normalQuery(table, request);
  await handleRematch(io, host);
  await handleRematch(io, guest);
  assert.equal(room.status, "ready");
  assert.equal(room.rematchReady.size, 0);
  assert.equal(events.some((e) => e.event === "match-starting"), false);
  assert.ok(events.some((e) => e.event === "room-error" && e.data.includes("No different problem")));
});
