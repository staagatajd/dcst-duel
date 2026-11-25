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
const { rooms, handleLeaveRoom, handleJoinRoom, toRoomState, resumeRoom, removeRoomPlayer } = require("../src/rooms.ts");
const { endMatch } = require("../src/finish.ts");
const { handleSubmitCode } = require("../src/submit.ts");
const { judgeSubmission } = require("../src/judge.ts");
const { MATCH_TIME_LIMIT_SECONDS, handleRematch, handleStartMatch } = require("../src/match.ts");
const { captureMatchDeadline, remainingMatchMs } = require("../../lib/match-clock.ts");

let room, io, host, guest, events, retries, rpcCalls, query, rpc, earlyCancellation;
const originalSetTimeout = global.setTimeout;
const originalClearTimeout = global.clearTimeout;
const originalError = console.error;
const originalFetch = global.fetch;
let clearedTimers;
const submission = { roundId: "match", roundNumber: 1, language: "python", code: "pass" };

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
  earlyCancellation = true;
  clearedTimers = new Set();
  global.fetch = async (url) => {
    assert.ok(String(url).startsWith("http://127.0.0.1:1/submissions?"));
    return new Response(JSON.stringify({ status: { id: 3 }, compile_output: null }));
  };
  global.setTimeout = (callback, delay) => { callback.delay = delay; retries.push(callback); return callback; };
  global.clearTimeout = (timer) => clearedTimers.add(timer);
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
    matchId: "match", problemId: "problem", roundNumber: 1,
    endsAt: Date.now() + (MATCH_TIME_LIMIT_SECONDS - 5) * 1000,
  };
  room.matchStarting = {
    roomCode: room.roomCode, roundId: room.matchId, roundNumber: 1, endsAt: room.endsAt,
    problem: { title: "Test problem", description: "Test", samples: [{ input: "1", expectedOutput: "1" }] },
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
  supabaseAdmin.rpc = async (name, args) => {
    if (name === "claim_early_duel_cancel") return { data: earlyCancellation, error: null };
    if (name === "lock_match_verdicts") {
      return query("submissions", { operation: "select", match_id: args.p_match_id });
    }
    if (name === "record_match_verdict") {
      const result = await query("submissions", {
        operation: "insert",
        value: { match_id: args.p_match_id, player_id: args.p_player_id,
          status: args.p_status, passed_tests: args.p_passed_tests, total_tests: args.p_total_tests },
      });
      return { data: !result.error, error: result.error };
    }
    rpcCalls.push(args);
    return rpc(args);
  };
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
const base64 = (text) => Buffer.from(text).toString("base64");

test("submission details reach only the submitter and hidden tests carry fixed outcomes", async () => {
  host.data.userId = room.players[0].userId = "feedback-player";
  const privateCases = [
    { input: "private wrong", status: 4, failure: "Wrong answer" },
    { input: "private runtime", status: 11, failure: "Runtime error" },
    { input: "private time", status: 5, failure: "Time limit exceeded" },
    { input: "private memory", status: 12, message: "Memory limit exceeded.", failure: "Memory limit exceeded" },
    { input: "private pass", status: 3 },
  ];
  const normalQuery = query;
  query = async (table, request) => table === "problem_test_cases"
    ? { data: [
      ...privateCases.map(({ input }) => ({ input, expected_output: "private expected", is_sample: false })),
      { input: "public input", expected_output: "public expected", is_sample: true },
    ], error: null }
    : normalQuery(table, request);
  global.fetch = async (url, options) => {
    const input = Buffer.from(JSON.parse(options.body).stdin, "base64").toString();
    const fixture = privateCases.find((test) => test.input === input);
    const fields = new URL(url).searchParams.get("fields");
    assert.equal(fields, fixture ? "status,message" : "status,stdout,stderr,compile_output,message");
    return new Response(JSON.stringify(fixture ? {
      status: { id: fixture.status, description: "private description" },
      message: base64(fixture.message ?? "private message"),
      stdout: base64("private stdout"),
      stderr: base64("private stderr"),
      compile_output: base64("private compiler output"),
    } : {
      status: { id: 4 },
      stdout: base64("x".repeat(2_001)),
      stderr: base64("public stderr"),
    }));
  };
  const normalRpc = supabaseAdmin.rpc;
  supabaseAdmin.rpc = async (name, args) => {
    assert.equal(name, "record_match_verdict");
    assert.deepEqual(Object.keys(args).sort(), [
      "p_judged_at", "p_language", "p_match_id", "p_passed_tests", "p_player_id", "p_sequence",
      "p_source_code", "p_status", "p_total_tests",
    ]);
    return normalRpc(name, args);
  };

  await handleSubmitCode(io, host, submission);

  assert.equal(events.length, 2);
  const [ownerEvent, opponentEvent] = JSON.parse(JSON.stringify(events));
  assert.equal(ownerEvent.target, "host");
  assert.equal(ownerEvent.event, "submission-result");
  assert.equal(ownerEvent.data.attempt, 1);
  assert.equal(ownerEvent.data.language, "python");
  assert.ok(Number.isFinite(Date.parse(ownerEvent.data.judgedAt)));
  assert.deepEqual(ownerEvent.data.tests.slice(0, -1), privateCases.map(({ failure }) => ({
    kind: "hidden",
    passed: !failure,
    ...(failure && { failure }),
  })));
  assert.deepEqual(ownerEvent.data.tests.at(-1), {
    kind: "sample",
    passed: false,
    failure: "Wrong answer",
    input: { text: "public input", truncated: false },
    expectedOutput: { text: "public expected", truncated: false },
    stdout: { text: "x".repeat(2_000), truncated: true },
    stderr: { text: "public stderr", truncated: false },
  });
  assert.equal(JSON.stringify(events).includes("private "), false);
  assert.deepEqual(opponentEvent, {
    target: "guest", event: "opponent-submission-result",
    data: { roundId: "match", status: "wrong_answer", passedTests: 1, totalTests: 6 },
  });
});

test("compile feedback uses a sample when available and omits hidden compiler text", async () => {
  const hidden = { input: "hidden", expectedOutput: "secret", isSample: false };
  const sample = { input: "sample", expectedOutput: "public", isSample: true };
  const diagnostic = "main.cpp:3: error: expected ';'\n" + "compiler note\n".repeat(170);
  const requests = [];
  global.fetch = async (_url, { body }) => {
    requests.push(Buffer.from(JSON.parse(body).stdin, "base64").toString());
    return new Response(JSON.stringify({ status: { id: 6 }, compile_output: base64(diagnostic) }));
  };

  const result = await judgeSubmission("cpp", "invalid", [hidden, sample], 1000);
  assert.deepEqual(requests, ["sample"]);
  assert.equal(result.status, "compile_error");
  assert.equal(result.passedTests, 0);
  assert.equal(result.totalTests, 2);
  assert.deepEqual(result.compileError, { text: diagnostic.slice(0, 2_000), truncated: true });
  assert.deepEqual(JSON.parse(JSON.stringify(result.tests[0])), { kind: "hidden", passed: false });

  const hiddenOnly = await judgeSubmission("cpp", "invalid", [hidden], 1000);
  assert.deepEqual(hiddenOnly.compileError, { text: "The compiler could not build this submission.", truncated: false });
  assert.equal(JSON.stringify(hiddenOnly).includes("compiler note"), false);
});

test("a sample runtime error keeps its diagnostics and mixed verdict precedence", async () => {
  const stderr = "Traceback (most recent call last):\nValueError: " + "x".repeat(2_001);
  global.fetch = async (_url, { body }) => {
    const sample = Buffer.from(JSON.parse(body).stdin, "base64").toString() === "sample";
    return new Response(JSON.stringify(sample
      ? { status: { id: 11 }, stderr: base64(stderr), message: base64("Exited with error status 1") }
      : { status: { id: 4 } }));
  };
  const result = await judgeSubmission("python", "invalid", [
    { input: "hidden", expectedOutput: "secret", isSample: false },
    { input: "sample", expectedOutput: "public", isSample: true },
  ], 1000);

  assert.equal(result.status, "wrong_answer");
  assert.equal(result.tests[1].failure, "Runtime error");
  assert.deepEqual(result.tests[1].stderr, { text: stderr.slice(0, 2_000), truncated: true });
  assert.deepEqual(result.tests[1].runtimeMessage, { text: "Exited with error status 1", truncated: false });
});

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

test("an early quit after using the allowance is an unrated forfeit without a winner verdict", async () => {
  earlyCancellation = false;
  await handleLeaveRoom(io, guest);
  assert.equal(rpcCalls[0].p_end_reason, "forfeit");
  assert.equal(rpcCalls[0].p_winner_id, "host");
  assert.equal(rpcCalls[0].p_rated, false);
});

test("a forfeit can be rated when the winner submitted judged code", async () => {
  room.endsAt = Date.now() + (MATCH_TIME_LIMIT_SECONDS - 70) * 1000;
  const normalQuery = query;
  query = async (table, request) => table === "submissions"
    ? { data: [{ player_id: "host", status: "compile_error", passed_tests: 0, total_tests: 5 }], error: null }
    : normalQuery(table, request);
  await handleLeaveRoom(io, guest);
  assert.equal(rpcCalls[0].p_rated, true);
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
  await handleSubmitCode(io, host, submission);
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
  await handleSubmitCode(io, guest, submission);
  assert.equal(saved, true);
  assert.equal(rpcCalls.length, 0);
  assert.equal(events.some((e) => e.event === "submission-result"), false);
  assert.equal(events.some((e) => e.event === "room-error"), true);
});

test("timeout waits for returned verdicts and keeps the first accepted winner", async () => {
  const now = Date.now;
  const base = now() + 4000;
  const normalQuery = query;
  const verdicts = [];
  let release;
  query = async (table, request) => {
    if (table !== "submissions") return normalQuery(table, request);
    if (request.operation === "select") return { data: verdicts, error: null };
    if (!verdicts.length) await new Promise((resolve) => { release = resolve; });
    verdicts.push(request.value);
    return { error: null };
  };
  try {
    Date.now = () => base;
    const first = handleSubmitCode(io, host, submission);
    await flush();
    const second = handleSubmitCode(io, guest, submission);
    await flush();
    const ending = endMatch(io, room, { type: "time_up" });
    assert.equal(rpcCalls.length, 0);
    release();
    await Promise.all([first, second, ending]);
    assert.deepEqual(verdicts.map((verdict) => verdict.player_id), ["host", "guest"]);
    assert.equal(rpcCalls[0].p_winner_id, "host");
    assert.equal(rpcCalls[0].p_end_reason, "accepted");
  } finally { Date.now = now; }
});

test("a player cannot join a room with a match pending completion", () => {
  room.players.pop();
  const newcomer = { ...guest, data: { userId: "new", username: "new" } };
  handleJoinRoom(io, newcomer, { roomCode: room.roomCode });
  assert.equal(room.players.length, 1);
  assert.equal(room.status, "playing");
});

test("a submission needs the active match ID and round number", async () => {
  const originalQuery = query;
  query = () => { assert.fail("stale submissions must not query the database"); };
  try {
    await handleSubmitCode(io, host, { ...submission, roundId: "previous-match" });
    await handleSubmitCode(io, host, { ...submission, roundNumber: 2 });
    assert.deepEqual(events.map((event) => event.data), [
      "This submission belongs to a different round.", "This submission belongs to a different round.",
    ]);
  } finally { query = originalQuery; }
});

test("a late judge failure cannot restore counters after match cleanup", async () => {
  const now = Date.now;
  const base = now() + 8000;
  let rejectJudge;
  global.fetch = () => new Promise((_resolve, reject) => { rejectJudge = reject; });
  try {
    Date.now = () => base;
    const pending = handleSubmitCode(io, host, submission);
    await flush();
    assert.equal(room.submissionCounts.get("host"), 1);
    await endMatch(io, room, { type: "time_up" });
    rejectJudge(new Error("Judge unavailable"));
    await pending;
    assert.equal(room.submissionCounts, undefined);
  } finally { Date.now = now; }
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

function useProblemPool(problems) {
  const normalQuery = query;
  query = async (table, request) => table === "problems" && request.columns === "id"
    ? { data: problems.filter((problem) => Object.entries(request)
        .every(([key, value]) => !(key in problem) || problem[key] === value))
        .map(({ id }) => ({ id })), error: null }
    : normalQuery(table, request);
}

test("new matches never pick an inactive problem", async (t) => {
  const random = Math.random;
  Math.random = () => 0;
  t.after(() => { Math.random = random; });
  useProblemPool([
    { id: "c3bb1607-5713-4796-a789-cde5758a84bd", is_active: false },
    { id: "active-problem", is_active: true },
  ]);
  room.status = "ready";
  delete room.matchId;
  await handleStartMatch(io, host);
  assert.equal(room.problemId, "active-problem");
  assert.equal(events.filter((e) => e.event === "match-starting").length, 1);
});

test("rematches exclude both inactive problems and the previous active problem", async (t) => {
  const random = Math.random;
  Math.random = () => 0;
  t.after(() => { Math.random = random; });
  await endMatch(io, room, { type: "time_up" });
  useProblemPool([
    { id: "c3bb1607-5713-4796-a789-cde5758a84bd", is_active: false },
    { id: "problem", is_active: true },
    { id: "next-problem", is_active: true },
  ]);
  await handleRematch(io, host);
  await handleRematch(io, guest);
  assert.equal(room.problemId, "next-problem");
  assert.equal(events.filter((e) => e.event === "match-starting").length, 1);
});

test("inactive alternatives cannot satisfy the different-problem rematch rule", async () => {
  await endMatch(io, room, { type: "time_up" });
  useProblemPool([
    { id: "problem", is_active: true },
    { id: "c3bb1607-5713-4796-a789-cde5758a84bd", is_active: false },
  ]);
  await handleRematch(io, host);
  await handleRematch(io, guest);
  assert.equal(room.status, "ready");
  assert.equal(events.some((e) => e.event === "match-starting"), false);
  assert.ok(events.some((e) => e.event === "room-error" && e.data.includes("No different problem")));
});

for (const problems of [[], [{ id: "hidden-problem", is_active: false }]]) {
  test(`new matches report No problems available with ${problems.length ? "only inactive problems" : "no problems"}`, async () => {
    useProblemPool(problems);
    room.status = "ready";
    delete room.matchId;
    await handleStartMatch(io, host);
    assert.equal(room.status, "ready");
    assert.equal(room.matchId, undefined);
    assert.equal(events.some((e) => e.event === "match-starting"), false);
    assert.ok(events.some((e) => e.event === "room-error" && e.data === "No problems available"));
  });

  test(`rematches report No problems available with ${problems.length ? "only inactive problems" : "no problems"}`, async () => {
    await endMatch(io, room, { type: "time_up" });
    useProblemPool(problems);
    await handleRematch(io, host);
    await handleRematch(io, guest);
    assert.equal(room.status, "ready");
    assert.equal(room.matchId, undefined);
    assert.equal(room.rematchReady.size, 0);
    assert.equal(events.some((e) => e.event === "match-starting"), false);
    assert.ok(events.some((e) => e.event === "room-error" && e.data === "No problems available"));
  });
}

async function disconnectSocket(socket) {
  socket.connected = false;
  io.sockets.sockets.delete(socket.id);
  await handleLeaveRoom(io, socket, true);
}

function reconnectSocket(original, id = `${original.id}-restored`) {
  const socket = {
    id, connected: true, data: { ...original.data }, joined: [],
    emit: (event, data) => events.push({ target: id, event, data }),
    join(code) { this.joined.push(code); }, leave() {},
  };
  io.sockets.sockets.set(id, socket);
  resumeRoom(io, socket);
  return socket;
}

test("disconnect preserves the match and reserves a 45-second grace period", async () => {
  await disconnectSocket(guest);
  assert.equal(room.players.length, 2);
  assert.equal(room.status, "playing");
  assert.equal(room.players[1].disconnected, true);
  assert.equal(room.graceTimers.get("guest").delay, 45000);
  assert.equal(rpcCalls.length, 0);
  assert.deepEqual(events.find((event) => event.event === "opponent-disconnected"), {
    target: "host", event: "opponent-disconnected", data: { seconds: 45 },
  });
});

test("reconnect restores membership and the original public match with fresh server time", async () => {
  const payload = room.matchStarting;
  await disconnectSocket(guest);
  const timer = room.graceTimers.get("guest");
  const restored = reconnectSocket(guest);
  assert.equal(room.players[1].socketId, restored.id);
  assert.equal(room.players[1].disconnected, false);
  assert.deepEqual(restored.joined, [room.roomCode]);
  assert.ok(clearedTimers.has(timer));
  assert.equal(room.graceTimers.size, 0);
  assert.ok(events.some((event) => event.target === restored.id && event.event === "room-state"));
  const replay = events.find((event) => event.target === restored.id && event.event === "match-starting");
  assert.deepEqual(replay.data.problem, payload.problem);
  assert.equal(replay.data.endsAt, payload.endsAt);
  assert.equal(typeof replay.data.serverNow, "number");
  assert.ok(events.some((event) => event.target === "host" && event.event === "opponent-reconnected"));
  await timer();
  await handleLeaveRoom(io, guest, true); // late event from the previous socket
  assert.equal(room.players[1].disconnected, false);
  assert.equal(rpcCalls.length, 0);
});

test("a stale grace callback cannot expire a newer disconnect", async () => {
  await disconnectSocket(guest);
  const oldTimer = room.graceTimers.get("guest");
  const restored = reconnectSocket(guest);
  await disconnectSocket(restored);
  const newTimer = room.graceTimers.get("guest");
  assert.notEqual(oldTimer, newTimer);
  await oldTimer();
  assert.equal(room.graceTimers.get("guest"), newTimer);
  assert.equal(rpcCalls.length, 0);
});

test("a reconnecting player receives the opponent's remaining grace countdown", async () => {
  await disconnectSocket(host);
  await disconnectSocket(guest);
  room.players[0].disconnectDeadline = Date.now() + 8000;
  const restored = reconnectSocket(guest);
  const notice = events.find((event) => event.target === restored.id && event.event === "opponent-disconnected");
  assert.ok(notice.data.seconds > 0 && notice.data.seconds <= 8);
  assert.equal(room.players[0].disconnected, true);
});

for (const startAge of [10, 70]) {
  test(`grace expiry at match age ${startAge + 45}s preserves the first-minute rule`, async () => {
    const originalNow = Date.now;
    const base = originalNow();
    room.endsAt = base + (MATCH_TIME_LIMIT_SECONDS - startAge) * 1000;
    try {
      Date.now = () => base;
      await disconnectSocket(guest);
      const timer = room.graceTimers.get("guest");
      Date.now = () => base + 45000;
      await timer();
      assert.equal(rpcCalls.length, 1);
      assert.equal(rpcCalls[0].p_end_reason, startAge < 15 ? "cancelled" : "forfeit");
      assert.equal(rpcCalls[0].p_rated, false);
      assert.equal(rpcCalls[0].p_winner_id, startAge < 15 ? null : "host");
      assert.equal(room.status, "waiting");
      assert.equal(room.players.length, 1);
    } finally { Date.now = originalNow; }
  });
}

test("both disconnected players abandon the match as an unrated cancellation", async () => {
  room.endsAt = Date.now() + (MATCH_TIME_LIMIT_SECONDS - 100) * 1000;
  await disconnectSocket(host);
  await disconnectSocket(guest);
  const hostTimer = room.graceTimers.get("host");
  const guestTimer = room.graceTimers.get("guest");
  await hostTimer();
  assert.deepEqual(rpcCalls[0], {
    p_match_id: "match", p_winner_id: null, p_is_draw: true,
    p_end_reason: "cancelled", p_rated: false,
  });
  assert.ok(clearedTimers.has(guestTimer));
  assert.equal(rooms.has(room.roomCode), false);
  await guestTimer();
  assert.equal(rpcCalls.length, 1);
});

test("explicit leave after reconnect forfeits immediately and cancels the grace timer", async () => {
  room.endsAt = Date.now() + (MATCH_TIME_LIMIT_SECONDS - 70) * 1000;
  await disconnectSocket(guest);
  const timer = room.graceTimers.get("guest");
  const restored = reconnectSocket(guest);
  await handleLeaveRoom(io, restored);
  assert.equal(rpcCalls[0].p_end_reason, "forfeit");
  assert.ok(clearedTimers.has(timer));
  assert.equal(room.matchStarting, undefined);
  await timer();
  assert.equal(rpcCalls.length, 1);
});

test("normal match completion clears grace timers and removes offline players", async () => {
  await disconnectSocket(guest);
  const timer = room.graceTimers.get("guest");
  await endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  assert.ok(clearedTimers.has(timer));
  assert.equal(room.graceTimers, undefined);
  assert.equal(room.matchStarting, undefined);
  assert.equal(room.status, "waiting");
  await timer();
  assert.equal(rpcCalls.length, 1);
});

test("deleting a room clears every grace timer", async () => {
  await disconnectSocket(host);
  await disconnectSocket(guest);
  const timers = [...room.graceTimers.values()];
  removeRoomPlayer(io, room, "host");
  assert.equal(rooms.has(room.roomCode), false);
  assert.ok(timers.every((timer) => clearedTimers.has(timer)));
  for (const timer of timers) await timer();
  assert.equal(rpcCalls.length, 0);
});

test("a disconnect while a result is being saved cannot replace the result", async () => {
  let release;
  rpc = (args) => new Promise((resolve) => { release = () => resolve({ data: storedResult(args), error: null }); });
  const finishing = endMatch(io, room, { type: "accepted", winnerUserId: "host" });
  await flush();
  await disconnectSocket(guest);
  assert.equal(room.graceTimers, undefined);
  release();
  await finishing;
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].p_end_reason, "accepted");
  assert.equal(room.players.length, 1);
});

test("returning after grace expiry cannot undo a forfeit during a database retry", async () => {
  room.endsAt = Date.now() + (MATCH_TIME_LIMIT_SECONDS - 70) * 1000;
  await disconnectSocket(guest);
  const timer = room.graceTimers.get("guest");
  rpc = async () => ({ error: { message: "Temporary RPC failure" } });
  await timer();
  assert.equal(room.ending, true);
  assert.equal(room.graceTimers, undefined);
  const restored = reconnectSocket(guest);
  rpc = async (args) => ({ data: storedResult(args), error: null });
  room.matchTimer();
  await flush();
  assert.equal(rpcCalls.length, 2);
  assert.equal(rpcCalls[1].p_end_reason, "forfeit");
  assert.ok(events.some((event) => event.target === restored.id && event.event === "match-finished" && event.data.outcome === "loss"));
});

test("disconnect outside a match reserves membership until grace expires", async () => {
  room.status = "ready";
  delete room.matchId;
  await disconnectSocket(guest);
  assert.equal(room.players.length, 2);
  assert.ok(room.graceTimers.get("guest"));
  await room.graceTimers.get("guest")();
  assert.equal(room.players.length, 1);
  assert.equal(rpcCalls.length, 0);
});

test("expired disconnects while match creation waits cannot leak an offline room", async () => {
  room.status = "ready";
  delete room.matchId;
  const normalQuery = query;
  let release;
  query = (table, request) => table === "problems" && request.columns === "id"
    ? new Promise((resolve) => { release = () => resolve({ data: [{ id: "problem" }], error: null }); })
    : normalQuery(table, request);
  const starting = handleStartMatch(io, host);
  await flush();
  await disconnectSocket(guest);
  await disconnectSocket(host);
  await room.graceTimers.get("guest")();
  assert.equal(rooms.has(room.roomCode), false);
  release();
  await starting;
  assert.equal(events.some((event) => event.event === "match-starting"), false);
});

test("explicit guest leave during match setup cannot leave a disconnected host behind", async () => {
  delete room.matchId;
  await disconnectSocket(host);
  const timer = room.graceTimers.get("host");
  await handleLeaveRoom(io, guest);
  assert.equal(rooms.has(room.roomCode), false);
  assert.ok(clearedTimers.has(timer));
  await timer();
  assert.equal(rpcCalls.length, 0);
});

test("a failed reservation release during disconnect grace is caught and retried", async () => {
  delete room.matchId;
  room.status = "ready";
  room.reservationId = "waiting";
  let releases = 0;
  rpc = async () => {
    releases++;
    return { data: releases > 1, error: releases === 1 ? new Error("temporary DB failure") : null };
  };

  await disconnectSocket(guest);
  await assert.doesNotReject(room.graceTimers.get("guest")());
  assert.equal(releases, 1);
  assert.equal(room.players.length, 2);
  room.graceTimers.get("guest")();
  await flush();
  assert.equal(releases, 2);
  assert.deepEqual(room.players.map((player) => player.userId), ["host"]);
});
