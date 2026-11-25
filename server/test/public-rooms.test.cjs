/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness uses tsx/cjs. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
Object.assign(process.env, {
  SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SECRET_KEY: "test-placeholder",
  SUPABASE_PUBLISHABLE_KEY: "test-placeholder", JUDGE0_URL: "http://127.0.0.1:1",
  JUDGE0_AUTH_HEADER: "X-Test-Token", JUDGE0_AUTH_TOKEN: "test-placeholder",
});
require("tsx/cjs");
const { Server } = require("socket.io");
const { io: client } = require("../../node_modules/socket.io-client");
const { supabaseAdmin } = require("../src/db.ts");
const { connectedUsers } = require("../src/auth.ts");
const { registerRoomHandlers } = require("../src/socket-handlers.ts");
const { rooms, clearGraceTimers, clearOpenRoomTimer, recoverWaitingRooms, maintainWaitingRooms, removeRoomPlayer, handleLeaveRoom } = require("../src/rooms.ts");
const { OPEN_ROOM_TIMEOUT_MS, READY_ROOM_TIMEOUT_MS } = require("../src/discovery.ts");
const { endMatch } = require("../src/finish.ts");
const { cancelStaleMatches } = require("../src/cleanup.ts");
const { GENERIC_CLIENT_ERROR } = require("../src/client-errors.ts");

const event = (socket, name, predicate = () => true) => new Promise((resolve, reject) => {
  const cleanup = () => { clearTimeout(timer); socket.off(name, listener); socket.off("connect_error", onError); };
  const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out: ${name}`)); }, 4000);
  const onError = (error) => { cleanup(); reject(error); };
  const listener = (data) => { if (!predicate(data)) return; cleanup(); resolve(data); };
  socket.on("connect_error", onError);
  socket.on(name, listener);
});

// A deterministic database adapter for real Socket.IO transport tests. Atomicity
// itself is tested separately with competing PostgreSQL sessions, never this mock.
function database() {
  const records = [];
  let sequence = 0;
  const calls = [];
  supabaseAdmin.from = (table) => {
    const filters = []; let operation = "read", value, single = false, limit;
    const b = {
      select() { return b; }, order() { return b; }, limit(size) { limit = size; return b; },
      single() { single = true; return b; },
      maybeSingle() { return b.single(); },
      eq(k,v) { filters.push((r) => r[k] === v); return b; },
      in(k,v) { filters.push((r) => v.includes(r[k])); return b; },
      is(k,v) { filters.push((r) => (r[k] ?? null) === v); return b; },
      not(k,_op,v) { filters.push((r) => r[k] !== v); return b; },
      gt(k,v) { filters.push((r) => r[k] > v); return b; },
      lte(k,v) { filters.push((r) => r[k] != null && r[k] <= v); return b; },
      update(v) { operation = "update"; value = v; return b; },
      insert(v) { operation = "insert"; value = v; return b; },
      then(resolve, reject) {
        return Promise.resolve().then(() => {
          if (table === "problems") return { data: single ? { title: "Shared problem", description: "Statement only" } : [{ id: "problem" }, { id: "different" }], error: null };
          if (table === "problem_test_cases") return { data: [{ input: "1", expected_output: "1" }], count: 1, error: null };
          if (table === "submissions") return { data: [], error: null };
          let rows = records.filter((r) => filters.every((f) => f(r)));
          if (operation === "update") rows.forEach((r) => Object.assign(r, value));
          if (operation === "insert") { rows = [{ id: `match-${++sequence}`, ...value }]; records.push(...rows); }
          if (limit !== undefined) rows = rows.slice(0, limit);
          rows = rows.map((r) => ({ ...r, profiles: { username: r.player1_id }, problems: { title: "Shared problem" }, host: { username: r.player1_id, rating: 1000 }, guest: r.player2_id ? { username: r.player2_id, rating: 1000 } : null }));
          return { data: single ? rows[0] ?? null : rows, error: null };
        }).then(resolve, reject);
      },
    }; return b;
  };
  supabaseAdmin.rpc = async (name, args = {}) => {
    calls.push({ name, args });
    const unavailable = (message) => ({ data: null, error: { message } });
    if (name === "create_waiting_room") {
      if (records.some((r) => r.status !== "finished" && [r.player1_id,r.player2_id].includes(args.p_host))) return unavailable("You are already in a room");
      const row = { id: `match-${++sequence}`, room_code: args.p_code, visibility: args.p_visibility,
        player1_id: args.p_host, player2_id: null, problem_id: null, status: "waiting",
        host_available: true, expires_at: new Date(Date.now() + 60000).toISOString() };
      records.push(row); return { data: { ...row }, error: null };
    }
    if (name === "reserve_room_slot") {
      if (records.some((r) => r.status !== "finished" && [r.player1_id,r.player2_id].includes(args.p_player))) return unavailable("You are already in a room");
      const now = new Date().toISOString();
      const r = records.find((r) => r.room_code === args.p_code && r.status === "waiting" && !r.player2_id && r.host_available && r.expires_at > now && (!r.open_expires_at || r.open_expires_at > now) && (!args.p_public_only || r.visibility === "public"));
      if (!r) return unavailable("Room is full or no longer available");
      Object.assign(r, { player2_id: args.p_player, open_expires_at: null,
        expires_at: new Date(Date.now() + READY_ROOM_TIMEOUT_MS).toISOString() });
      return { data: { ...r }, error: null };
    }
    if (name === "release_waiting_room") {
      const r = records.find((r) => r.id === args.p_match && r.status === "waiting");
      if (r?.player1_id === args.p_player) Object.assign(r, { status: "finished", end_reason: "cancelled", host_available: false });
      else if (r?.player2_id === args.p_player) r.player2_id = null;
      else return { data: false, error: null };
      return { data: true, error: null };
    }
    if (name === "expire_waiting_rooms") {
      const now = new Date().toISOString();
      records.filter((r) => r.status === "waiting" && (r.expires_at <= now ||
        (!r.player2_id && r.host_available && r.open_expires_at && r.open_expires_at <= now)))
        .forEach((r) => Object.assign(r, { status: "finished", end_reason: "cancelled", host_available: false }));
    }
    if (name === "lock_match_verdicts") return { data: [], error: null };
    if (name === "claim_early_duel_cancel") return { data: true, error: null };
    if (name === "finish_match") {
      const r = records.find((r) => r.id === args.p_match_id);
      Object.assign(r, { status: "finished", end_reason: args.p_end_reason });
      return { data: { ...r, winner_id: args.p_winner_id, is_draw: args.p_is_draw,
        player1_rating_after: 1000, player2_rating_after: 1000, player1_rating_change: 0, player2_rating_change: 0 }, error: null };
    }
    return { data: null, error: null };
  };
  return { records, calls };
}

async function backend(recover = false) {
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  // Stand in for Supabase token verification with fixed test identities only.
  io.use((socket, next) => {
    if (!/^(host|guest|third)(-[a-z]+)?$/.test(socket.handshake.auth.token ?? "")) return next(new Error("Unauthorized"));
    socket.data = { userId: socket.handshake.auth.token, username: socket.handshake.auth.token, rating: 1000 };
    next();
  });
  registerRoomHandlers(io);
  if (recover) await recoverWaitingRooms(io);
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const clients = [];
  async function connect(user, replay = "room-reset", setup) {
    const socket = client(`http://127.0.0.1:${httpServer.address().port}`, { auth: { token: user }, transports: ["websocket"], autoConnect: false, reconnection: false });
    clients.push(socket);
    setup?.(socket);
    const ready = event(socket, replay);
    socket.connect(); await ready;
    const initial = event(socket, "rooms:list"); socket.emit("rooms:get"); await initial;
    return socket;
  }
  async function close() {
    for (const c of clients) c.disconnect();
    await new Promise((resolve) => io.close(resolve));
    // Drain queued disconnect work before resetting the simulated process cache.
    await new Promise(setImmediate); await new Promise(setImmediate);
    for (const r of rooms.values()) { clearGraceTimers(r); clearOpenRoomTimer(r); if (r.matchTimer) clearTimeout(r.matchTimer); }
    rooms.clear(); connectedUsers.clear();
  }
  return { io, connect, close };
}

function shortOpenTimeout(t, ms = 180) {
  const previous = { NODE_ENV: process.env.NODE_ENV, TEST_OPEN_ROOM_TIMEOUT_MS: process.env.TEST_OPEN_ROOM_TIMEOUT_MS };
  process.env.NODE_ENV = "test";
  process.env.TEST_OPEN_ROOM_TIMEOUT_MS = String(ms);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  return ms;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("unexpected create/join failures are logged only on the server and known room errors keep their messages", async (t) => {
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-errors"), guest = await b.connect("guest-errors");
  const originalRpc = supabaseAdmin.rpc, originalError = console.error, logs = [];
  console.error = (...args) => logs.push(args.map(String).join(" "));
  t.after(() => { console.error = originalError; });
  let failure;
  supabaseAdmin.rpc = async (name, args) => {
    if (failure?.rpc === name) {
      if (failure.thrown) throw new Error(failure.message);
      return { data: null, error: { message: failure.message, code: "42703", details: "private database details" } };
    }
    return originalRpc(name, args);
  };
  for (const [message, thrown, expected] of [
    ["private create database error", false, GENERIC_CLIENT_ERROR],
    ["private create network error", true, GENERIC_CLIENT_ERROR],
    ["You are already in a room", false, "You are already in a room"],
  ]) {
    failure = { rpc: "create_waiting_room", message, thrown };
    const refused = event(host, "room-error"); host.emit("create-room");
    assert.equal(await refused, expected);
    assert.equal(db.records.length, 0);
  }
  failure = undefined;
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  for (const [message, thrown, expected] of [
    ["private join database error", false, GENERIC_CLIENT_ERROR],
    ["private join network error", true, GENERIC_CLIENT_ERROR],
    ["Room is full or no longer available", false, "Room is full or no longer available"],
  ]) {
    failure = { rpc: "reserve_room_slot", message, thrown };
    const refused = event(guest, "room-error"); guest.emit("join-public-room", { roomCode });
    assert.equal(await refused, expected);
  }
  for (const message of ["private create database error", "private create network error", "private join database error", "private join network error", "private database details"]) {
    assert.ok(logs.some((line) => line.includes(message)), `Missing server log: ${message}`);
  }
  failure = undefined;
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
});

test("wrong guesses mixed with successful joins still block the user, including after reconnect", async (t) => {
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-throttle"); let guest = await b.connect("guest-throttle");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  for (let attempt = 0; attempt < 5; attempt++) {
    const refused = event(guest, "room-error");
    guest.emit(attempt % 2 ? "join-public-room" : "join-room", { roomCode: "ZZZZZZ" });
    assert.equal(await refused, "Room not available");
    if (attempt === 1 || attempt === 3) {
      const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
      const alone = event(host, "room-state", (state) => state.players.length === 1);
      guest.emit("leave-room"); await alone;
    }
  }
  let blocked = event(guest, "room-error"); guest.emit("join-public-room", { roomCode });
  assert.equal(await blocked, "Too many attempts. Wait a minute.");
  assert.equal(db.records[0].player2_id, null);
  guest.disconnect();
  const deadline = Date.now() + 1000;
  while (connectedUsers.has("guest-throttle") && Date.now() < deadline) await delay(5);
  assert.equal(connectedUsers.has("guest-throttle"), false);
  guest = await b.connect("guest-throttle");
  blocked = event(guest, "room-error"); guest.emit("join-room", { roomCode });
  assert.equal(await blocked, "Too many attempts. Wait a minute.");
});

test("duplicate creates and create/join requests during a running match are refused by the server", async (t) => {
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-guards"), guest = await b.connect("guest-guards"), third = await b.connect("third-guards");
  const created = event(host, "room-created"), duplicate = event(host, "room-error");
  host.emit("create-room", { visibility: "public" }); host.emit("create-room", { visibility: "public" });
  const { roomCode } = await created;
  assert.equal(await duplicate, "You already have an open room. Leave it first.");
  assert.equal(db.records.length, 1);
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
  const started = event(guest, "match-starting"); host.emit("start-match"); await started;
  const other = event(third, "room-created"); third.emit("create-room", { visibility: "public" });
  const otherRoom = await other;
  for (const player of [host, guest]) {
    for (const [name, payload] of [["create-room", { visibility: "public" }], ["join-room", otherRoom], ["join-public-room", otherRoom]]) {
      const refused = event(player, "room-error"); player.emit(name, payload);
      assert.equal(await refused, "You are already in a match. Leave it first.");
    }
  }
  assert.equal(db.records.length, 2); assert.equal(db.records[1].player2_id, null);
});

test("empty rooms expire on their fixed deadline and immediately broadcast removal to every browser", async (t) => {
  const timeout = shortOpenTimeout(t, 250);
  assert.equal(OPEN_ROOM_TIMEOUT_MS, 5 * 60_000);
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-expiry"), guest = await b.connect("guest-expiry"), third = await b.connect("third-expiry");
  const listed = event(guest, "rooms:list", (list) => list.length === 1);
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" });
  const { roomCode } = await created; await listed;
  const deadline = db.records[0].open_expires_at;
  assert.ok(Date.parse(deadline) <= Date.now() + timeout);
  const closed = event(host, "room-closed"), removed = [guest, third].map((s) => event(s, "rooms:list", (list) => list.length === 0));
  await maintainWaitingRooms(b.io); await maintainWaitingRooms(b.io);
  assert.equal(db.records[0].open_expires_at, deadline);
  assert.equal((await closed).reason, "Room expired"); await Promise.all(removed);
  assert.equal(rooms.has(roomCode), false);
  assert.equal(db.records[0].status, "finished"); assert.equal(db.records[0].end_reason, "cancelled");
  assert.equal(db.calls.some((c) => c.name === "finish_match"), false);
  const recreated = event(host, "room-created"); host.emit("create-room"); await recreated;
});

test("a committed join wins expiry even when its response arrives after the deadline", async (t) => {
  const timeout = shortOpenTimeout(t);
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-joinwins"), guest = await b.connect("guest-joinwins");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const originalRpc = supabaseAdmin.rpc;
  let release, signal; const committed = new Promise((resolve) => { signal = resolve; });
  const response = new Promise((resolve) => { release = resolve; }); t.after(release);
  supabaseAdmin.rpc = async (name, args) => {
    const result = await originalRpc(name, args);
    if (name === "reserve_room_slot") { signal(); await response; }
    return result;
  };
  const closed = []; host.on("room-closed", (data) => closed.push(data));
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await committed;
  await delay(timeout + 30); await maintainWaitingRooms(b.io);
  assert.equal(db.records[0].status, "waiting"); assert.equal(db.records[0].player2_id, "guest-joinwins");
  assert.deepEqual(closed, []); assert.ok(rooms.has(roomCode));
  release(); await joined;
  assert.equal(rooms.get(roomCode).status, "ready");
  const started = event(guest, "match-starting"); host.emit("start-match"); await started;
});

test("expiry wins against a pending join that has not reserved the database slot", async (t) => {
  shortOpenTimeout(t);
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-expirywins"), guest = await b.connect("guest-expirywins");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const originalRpc = supabaseAdmin.rpc;
  let release, signal; const pending = new Promise((resolve) => { signal = resolve; });
  const gate = new Promise((resolve) => { release = resolve; }); t.after(release);
  supabaseAdmin.rpc = async (name, args) => {
    if (name === "reserve_room_slot") { signal(); await gate; }
    return originalRpc(name, args);
  };
  const closed = event(host, "room-closed"), removed = event(guest, "rooms:list", (list) => list.length === 0);
  const refused = event(guest, "room-error"); guest.emit("join-public-room", { roomCode }); await pending;
  await closed; await removed;
  release(); assert.match(await refused, /full or no longer available/);
  assert.equal(db.records[0].status, "finished"); assert.equal(db.records[0].player2_id, null);
  assert.equal(rooms.has(roomCode), false);
});

test("startup cancels old empty rooms and preserves a surviving room's deadline across recovery", async (t) => {
  shortOpenTimeout(t, 350);
  const db = database(); let b = await backend(); t.after(() => b.close());
  let host = await b.connect("host-recovery");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const deadline = db.records[0].open_expires_at;
  await b.close();
  db.records.push({ ...db.records[0], id: "stale", room_code: "OLDOLD", player1_id: "host-stale", host_available: true,
    expires_at: new Date(Date.now() + 60000).toISOString(), open_expires_at: new Date(Date.now() - 1000).toISOString() });
  b = await backend(true);
  assert.equal(db.records[1].end_reason, "cancelled"); assert.equal(rooms.has("OLDOLD"), false);
  assert.equal(db.records[0].open_expires_at, deadline);
  host = await b.connect("host-recovery", "room-state");
  const closed = event(host, "room-closed"); await closed;
  assert.equal(rooms.has(roomCode), false);
});

test("disconnect retains the existing grace period even if the open deadline passes; explicit leave stays immediate", async (t) => {
  const timeout = shortOpenTimeout(t);
  const db = database(), b = await backend(); t.after(() => b.close());
  let host = await b.connect("host-disconnect"), guest = await b.connect("guest-disconnect");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const hidden = event(guest, "rooms:list", (list) => list.length === 0); host.disconnect(); await hidden;
  await delay(timeout + 30); await maintainWaitingRooms(b.io);
  assert.equal(db.records[0].status, "waiting"); assert.ok(rooms.get(roomCode).graceTimers.has("host-disconnect"));
  let closed;
  host = await b.connect("host-disconnect", "room-state", (socket) => { closed = event(socket, "room-closed"); });
  await closed;
  assert.equal(db.records[0].end_reason, "cancelled");
  const fresh = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); await fresh;
  const removed = event(guest, "rooms:list", (list) => list.length === 0); host.emit("leave-room"); await removed;
  assert.equal(db.records[1].end_reason, "cancelled"); assert.equal(rooms.size, 0);
});

test("a guest leaving starts a fresh deadline after a joined room outlives its original open timeout", async (t) => {
  const timeout = shortOpenTimeout(t);
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-reopen"), guest = await b.connect("guest-reopen");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
  await delay(timeout + 30); await maintainWaitingRooms(b.io);
  assert.equal(rooms.get(roomCode).status, "ready");
  const waiting = event(host, "room-state", (state) => state.players.length === 1);
  guest.emit("leave-room"); await waiting;
  assert.ok(Date.parse(db.records[0].open_expires_at) > Date.now());
  const closed = event(host, "room-closed"); await closed;
  assert.equal(db.records[0].end_reason, "cancelled"); assert.equal(rooms.has(roomCode), false);
});

test("a full ready room retains its deadline and expiration notifies both players", async (t) => {
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest");
  const created = event(host, "room-created"); host.emit("create-room"); const { roomCode } = await created;
  const joined = event(guest, "room-joined"); guest.emit("join-room", { roomCode }); await joined;
  const deadline = db.records[0].expires_at;
  assert.ok(Date.parse(deadline) > Date.now() + 60_000);
  await maintainWaitingRooms(b.io);
  assert.equal(db.records[0].expires_at, deadline);
  db.records[0].expires_at = new Date(Date.now() - 1).toISOString();
  const closed = [event(host, "room-closed"), event(guest, "room-closed")];
  await maintainWaitingRooms(b.io);
  for (const notice of await Promise.all(closed)) assert.equal(notice.reason, "Room expired");
  assert.equal(rooms.has(roomCode), false);
});

test("the test timeout override cannot shorten production's five-minute timeout", async (t) => {
  shortOpenTimeout(t, 1); process.env.NODE_ENV = "production";
  const db = database(), b = await backend(); t.after(() => b.close());
  const host = await b.connect("host-production");
  const before = Date.now(), created = event(host, "room-created"); host.emit("create-room"); await created;
  const deadline = Date.parse(db.records[0].open_expires_at);
  assert.ok(deadline >= before + OPEN_ROOM_TIMEOUT_MS);
  assert.ok(deadline <= Date.now() + OPEN_ROOM_TIMEOUT_MS);
});

test("real Socket.IO clients discover, join and play the same public match; private rooms stay private", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest"), third = await b.connect("third");
  const listed = event(guest, "rooms:list", (list) => list.length === 1);
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" });
  const { roomCode } = await created;
  const list = await listed;
  assert.deepEqual(list, [{ roomCode, hostUsername: "host", mode: "Race", playerCount: 1 }]);
  assert.equal(db.records[0].problem_id, null);
  const removed = event(third, "rooms:list", (list) => list.length === 0);
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined; await removed;
  const full = event(third, "room-error"); third.emit("join-public-room", { roomCode }); assert.match(await full, /available/);
  const hostMatch = event(host, "match-starting"), guestMatch = event(guest, "match-starting");
  host.emit("start-match");
  const [a,c] = await Promise.all([hostMatch,guestMatch]);
  assert.deepEqual(a,c); assert.equal(a.problem.title, "Shared problem"); assert.deepEqual(a.problem.samples, [{ input: "1", expectedOutput: "1" }]);
  assert.equal(db.records.length, 1); assert.equal(db.records[0].status, "in_progress");
  const finished = event(guest, "match-finished"); host.emit("leave-room"); assert.equal((await finished).outcome, "cancelled");
  assert.equal(db.records[0].status, "finished");
  const privateCreated = event(third, "room-created"); third.emit("create-room"); const privateRoom = await privateCreated;
  const snapshot = event(guest, "rooms:list"); guest.emit("rooms:get"); assert.deepEqual(await snapshot, []);
  const forbidden = event(guest, "room-error"); guest.emit("join-public-room", privateRoom); assert.match(await forbidden, /available/);
  const privateJoined = event(guest, "room-joined"); guest.emit("join-room", privateRoom); await privateJoined;
  assert.equal(db.records[1].player2_id, "guest");
});

test("waiting rooms survive reconnect and restart, and abandoned leases are reconciled", async (t) => {
  const db = database(); let b = await backend(); t.after(() => b.close());
  let host = await b.connect("host"); const guest = await b.connect("guest");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const hidden = event(guest, "rooms:list", (list) => list.length === 0); host.disconnect(); await hidden;
  assert.equal(db.records[0].status, "waiting"); assert.ok(rooms.get(roomCode).players[0].disconnected);
  host = await b.connect("host", "room-state"); assert.equal(rooms.get(roomCode).players[0].disconnected, false);
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
  await b.close(); b = await backend(true);
  assert.equal(rooms.get(roomCode).players.length, 2); assert.equal(db.records[0].host_available, false);
  host = await b.connect("host", "room-state"); const restoredGuest = await b.connect("guest", "room-state");
  assert.ok(rooms.get(roomCode).players.every((p) => !p.disconnected));
  const waiting = event(host, "room-state", (s) => s.players.length === 1);
  restoredGuest.emit("leave-room"); await waiting; assert.equal(db.records[0].player2_id, null);
  const closed = event(host, "room-closed");
  // Simulate a lease lost during a long database outage; renewal cannot resurrect it.
  db.records[0].expires_at = new Date(Date.now()-1000).toISOString();
  await maintainWaitingRooms(b.io); await closed;
  assert.equal(rooms.has(roomCode), false); assert.equal(db.records[0].status, "finished");
});

test("permanent waiting-host abandonment closes its persistent reservation", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const room = rooms.get(roomCode);
  await removeRoomPlayer(b.io, room, "host");
  assert.equal(db.records[0].status, "finished"); assert.equal(rooms.has(roomCode), false);
});

test("completed public matches stay closed and both players use the existing rematch flow", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest"), third = await b.connect("third");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
  const started = event(guest, "match-starting"); host.emit("start-match"); await started;
  const result = event(guest, "match-finished");
  const snapshot = event(third, "rooms:list", (list) => list.length === 0);
  await endMatch(b.io, rooms.get(roomCode), { type: "accepted", winnerUserId: "host" }); await result;
  assert.deepEqual(await snapshot, []);
  const a = event(host, "match-starting"), c = event(guest, "match-starting");
  host.emit("request-rematch"); guest.emit("request-rematch");
  assert.deepEqual(await a, await c);
  assert.equal(db.records.length, 2); assert.equal(db.records[0].status, "finished");
  assert.equal(db.records[1].status, "in_progress"); assert.equal(db.records[1].visibility, "public");
  assert.equal(db.records[1].room_code, roomCode);
  assert.notEqual(db.records[1].problem_id, db.records[0].problem_id);
});

test("successive room-list requests are coalesced during the cooldown", async (t) => {
  database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host");
  const originalFrom = supabaseAdmin.from;
  let reads = 0;
  supabaseAdmin.from = (table) => { if (table === "matches") reads++; return originalFrom(table); };
  for (let i = 0; i < 5; i++) host.emit("rooms:get");
  await delay(30);
  assert.equal(reads, 0);
});

test("a guest leaving during match activation cannot race slot release against the committed match", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest");
  const created = event(host, "room-created"); host.emit("create-room", { visibility: "public" }); const { roomCode } = await created;
  const joined = event(guest, "room-joined"); guest.emit("join-public-room", { roomCode }); await joined;
  const originalFrom = supabaseAdmin.from;
  let release, committed;
  const gate = new Promise((resolve) => { committed = resolve; });
  supabaseAdmin.from = (table) => {
    const builder = originalFrom(table);
    if (table !== "matches") return builder;
    const update = builder.update, then = builder.then;
    let activation = false;
    builder.update = (fields) => { activation = fields.status === "in_progress"; return update(fields); };
    builder.then = (resolve, reject) => then(async (result) => {
      if (activation) { committed(); await new Promise((resume) => { release = resume; }); }
      return resolve(result);
    }, reject);
    return builder;
  };
  const cancelled = event(host, "match-finished"); host.emit("start-match"); await gate;
  const room = rooms.get(roomCode);
  await handleLeaveRoom(b.io, b.io.sockets.sockets.get(room.players[1].socketId));
  assert.ok(room.pendingLeaves.has("guest")); assert.equal(room.players.length, 2);
  release(); assert.equal((await cancelled).outcome, "cancelled");
  assert.equal(db.records[0].status, "finished");
  assert.equal(db.records[0].end_reason, "cancelled");
});

test("start waits for the room to settle when a guest release is already pending", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest");
  const created = event(host, "room-created"); host.emit("create-room"); const { roomCode } = await created;
  const joined = event(guest, "room-joined"); guest.emit("join-room", { roomCode }); await joined;
  const originalRpc = supabaseAdmin.rpc;
  let release, entered;
  const pending = new Promise((resolve) => { entered = resolve; });
  supabaseAdmin.rpc = async (name, args) => {
    if (name === "release_waiting_room") {
      await new Promise((resume) => { release = resume; entered(); });
    }
    return originalRpc(name, args);
  };
  guest.emit("leave-room");
  await pending;
  const refused = event(host, "room-error"); host.emit("start-match");
  assert.equal(await refused, "Room is no longer available");
  supabaseAdmin.rpc = originalRpc;
  const waiting = event(host, "room-state", (state) => state.status === "waiting");
  release();
  await waiting;
  assert.equal(db.records[0].status, "waiting");
  assert.equal(db.records[0].player2_id, null);
});

test("the last available room slot includes a reservation still being saved", async (t) => {
  database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host"), guest = await b.connect("guest");
  for (let i = 0; i < 499; i++) rooms.set(String(i), { status: "playing", players: [] });
  const originalRpc = supabaseAdmin.rpc;
  let release, entered;
  const pending = new Promise((resolve) => { entered = resolve; });
  supabaseAdmin.rpc = async (name, args) => {
    if (name === "create_waiting_room") {
      await new Promise((resume) => { release = resume; entered(); });
    }
    return originalRpc(name, args);
  };
  const created = event(host, "room-created"); host.emit("create-room"); await pending;
  const refused = event(guest, "room-error"); guest.emit("create-room");
  assert.equal(await refused, "The arena is full. Try again later.");
  supabaseAdmin.rpc = originalRpc;
  release(); await created;
  assert.equal(rooms.size, 500);
});

test("maintenance checks a tracked reservation past the first 500 waiting records", async (t) => {
  const db = database(); const b = await backend(); t.after(() => b.close());
  const host = await b.connect("host");
  for (let i = 0; i < 500; i++) {
    db.records.push({ id: String(i), status: "waiting", expires_at: new Date(Date.now() + 60000).toISOString() });
  }
  const created = event(host, "room-created"); host.emit("create-room"); const { roomCode } = await created;
  await maintainWaitingRooms(b.io);
  assert.equal(rooms.get(roomCode)?.status, "waiting");
});

test("failed recovery preserves stage and Supabase diagnostics without publishing a partial cache", async () => {
  database();
  const rows = [1,2].map((n) => ({ id: `saved-${n}`, room_code: `ROOMA${n}`, player1_id: `host-${n}`,
    player2_id: null, problem_id: "problem", visibility: "public", host: { username: `host-${n}`, rating: 1000 } }));
  supabaseAdmin.rpc = async () => ({ data: null, error: null });
  let updates = 0;
  supabaseAdmin.from = () => {
    let update = false;
    const b = {
      select() { return b; }, eq() { return b; }, not() { return b; }, limit() { return b; },
      update() { update = true; return b; },
      then(resolve, reject) {
        return Promise.resolve(update
          ? (++updates === 2 ? { error: { message: "Connection interrupted", code: "08006" } } : { error: null })
          : { data: rows, error: null }).then(resolve, reject);
      },
    }; return b;
  };
  await assert.rejects(recoverWaitingRooms({}), /Waiting-room recovery update failed.*Connection interrupted.*08006/);
  assert.equal(rooms.size, 0);
  await recoverWaitingRooms({});
  assert.equal(rooms.size, 2);
  for (const room of rooms.values()) clearGraceTimers(room);
  rooms.clear();
});

test("initial cleanup failures propagate instead of falsely completing startup", async () => {
  database();
  supabaseAdmin.from = () => {
    const b = {
      select() { return b; }, eq() { return b; }, order() { return b; }, range() { return b; },
      then(resolve, reject) { return Promise.resolve({ data: null, error: { message: "Database unavailable", code: "08006" } }).then(resolve, reject); },
    }; return b;
  };
  await assert.rejects(cancelStaleMatches(), /Match cleanup failed.*Could not read orphaned matches.*Database unavailable.*08006/);
});
