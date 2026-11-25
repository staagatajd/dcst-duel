import crypto from "crypto";
import { Server, Socket } from "socket.io";
import { endMatch } from "./finish";
import { MATCH_TIME_LIMIT_SECONDS } from "./match";
import { supabaseAdmin } from "./db";
import { createReservation, releaseReservation, resetOpenRoomDeadline, setHostAvailability, publishRooms, type WaitingMatch } from "./discovery";
import { describeError } from "./errors";
import { clientErrorMessage } from "./client-errors";

export interface RoomPlayer {
  userId: string;
  username: string;
  socketId: string;
  rating?: number;
  disconnected?: boolean;
  disconnectDeadline?: number;
}

export type RoomStatus = "waiting" | "ready" | "playing";

export interface MatchStartingPayload {
  roomCode: string;
  roundId: string;
  roundNumber: number;
  problem: {
    title: string;
    description: string;
    samples: { input: string; expectedOutput: string }[];
  };
  endsAt: number;
}

export interface Room {
  visibility?: "public" | "private";
  reservationId?: string;
  roomCode: string;
  hostUserId: string;
  players: RoomPlayer[];
  status: RoomStatus;
  matchId?: string;
  problemId?: string;
  lastProblemId?: string;
  roundNumber?: number;
  endsAt?: number;
  ending?: boolean;
  verdictWrites?: Promise<void>;
  verdictSequence?: number;
  submissionCounts?: Map<string, number>;
  matchTimer?: ReturnType<typeof setTimeout>;
  openExpiresAt?: number;
  readyExpiresAt?: number;
  openRoomTimer?: ReturnType<typeof setTimeout>;
  graceTimers?: Map<string, ReturnType<typeof setTimeout>>;
  matchStarting?: MatchStartingPayload;
  pendingLeaves?: Set<string>;
  awaitingRematch?: boolean;
  rematchReady?: Set<string>;
  removals?: Map<string, Promise<boolean | void>>;
}

export interface PublicRoomState {
  visibility: "public" | "private";
  roomCode: string;
  status: RoomStatus;
  hostUsername: string;
  rematchRequired: boolean;
  players: { username: string; rating?: number; rematchReady: boolean; disconnected: boolean }[];
}

// In-memory room store: roomCode -> Room
export const rooms = new Map<string, Room>();
const pendingRoomCodes = new Set<string>();
const MAX_ROOMS = 500;

export const DISCONNECT_GRACE_MS = 45_000;

export function clearOpenRoomTimer(room: Room): void {
  clearTimeout(room.openRoomTimer);
  delete room.openRoomTimer;
}

function closeExpiredRoom(io: Server, room: Room): void {
  if (rooms.get(room.roomCode) !== room) return;
  clearOpenRoomTimer(room);
  clearGraceTimers(room);
  for (const player of room.players) {
    io.to(player.socketId).emit("room-closed", { reason: "Room expired", hostUsername: "The room" });
    io.sockets.sockets.get(player.socketId)?.leave(room.roomCode);
  }
  rooms.delete(room.roomCode);
}

/** PostgreSQL decides whether expiry or a concurrent guest reservation wins. */
function scheduleOpenRoomExpiry(io: Server, room: Room, retryMs?: number): void {
  clearOpenRoomTimer(room);
  if (!room.openExpiresAt || !room.reservationId || room.status !== "waiting") return;
  const reservationId = room.reservationId;
  room.openRoomTimer = setTimeout(async () => {
    delete room.openRoomTimer;
    if (rooms.get(room.roomCode) !== room || room.status !== "waiting" || room.players.length !== 1 ||
        room.players[0].disconnected) return;
    if (room.openExpiresAt !== undefined && Date.now() < room.openExpiresAt) {
      scheduleOpenRoomExpiry(io, room);
      return;
    }
    try {
      const { data, error } = await supabaseAdmin.from("matches")
        .update({ status: "finished", end_reason: "cancelled", ended_at: new Date().toISOString(), host_available: false })
        .eq("id", reservationId).eq("status", "waiting").is("player2_id", null).eq("host_available", true)
        .lte("open_expires_at", new Date().toISOString()).select("id");
      if (error) throw error;
      // A successful join clears open_expires_at atomically, even if its RPC
      // response is delayed and the guest has not reached the memory cache yet.
      if (data?.length) closeExpiredRoom(io, room);
      await publishRooms(io);
    } catch (error) {
      console.error(`Open-room expiry failed: ${describeError(error)}`);
      if (rooms.get(room.roomCode) === room) scheduleOpenRoomExpiry(io, room, 3000);
    }
  }, retryMs ?? Math.max(0, room.openExpiresAt - Date.now()));
  room.openRoomTimer.unref();
}

export function clearGraceTimers(room: Room): void {
  for (const timer of room.graceTimers?.values() ?? []) clearTimeout(timer);
  room.graceTimers?.clear();
  delete room.graceTimers;
  for (const player of room.players) delete player.disconnectDeadline;
}

/** Restore membership using only the identity verified by authMiddleware. */
export async function resumeRoom(io: Server, socket: Socket): Promise<void> {
  let room = getRoomByUserId(socket.data.userId);
  const pending = room?.removals?.get(socket.data.userId);
  if (pending) {
    await pending;
    room = getRoomByUserId(socket.data.userId);
  }
  const player = room?.players.find((p) => p.userId === socket.data.userId);
  if (!room || !player?.disconnected) return;

  const timer = room.graceTimers?.get(player.userId);
  if (timer) clearTimeout(timer);
  room.graceTimers?.delete(player.userId);
  player.disconnected = false;
  delete player.disconnectDeadline;
  player.socketId = socket.id;
  socket.data.rating = player.rating;
  socket.join(room.roomCode);

  const opponent = room.players.find((p) => p.userId !== player.userId);
  if (opponent) io.to(opponent.socketId).emit("opponent-reconnected");
  socket.emit("room-state", toRoomState(room));
  io.to(room.roomCode).emit("room-state", toRoomState(room));
  if (room.hostUserId === player.userId && room.status !== "playing") {
    await setHostAvailability(room, true);
    scheduleOpenRoomExpiry(io, room);
    if (room.visibility) await publishRooms(io);
  }
  if (room.status === "playing" && room.matchStarting) {
    socket.emit("match-starting", { ...room.matchStarting, serverNow: Date.now() });
    // Both players may have dropped; restore the remaining opponent countdown.
    if (opponent?.disconnected && opponent.disconnectDeadline !== undefined) {
      socket.emit("opponent-disconnected", {
        seconds: Math.max(0, Math.ceil((opponent.disconnectDeadline - Date.now()) / 1000)),
      });
    }
  }
}

interface RoomRateLimit {
  attempts: number[];
  blockedUntil: number;
}

const failedJoinAttempts = new Map<string, RoomRateLimit>();
const createRoomAttempts = new Map<string, RoomRateLimit>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MESSAGE = "Too many attempts. Wait a minute.";

function pruneRoomAttempts(
  limits: Map<string, RoomRateLimit>, userId: string, now: number
): RoomRateLimit | undefined {
  const entry = limits.get(userId);
  if (!entry) return;
  entry.attempts = entry.attempts.filter((time) => time > now - RATE_LIMIT_WINDOW_MS);
  if (entry.attempts.length === 0 && entry.blockedUntil <= now) {
    limits.delete(userId);
    return;
  }
  return entry;
}

function isRoomRateLimited(
  limits: Map<string, RoomRateLimit>, userId: string, maxAttempts?: number
): boolean {
  const now = Date.now();
  const entry = pruneRoomAttempts(limits, userId, now);
  return !!entry && (entry.blockedUntil > now ||
    (maxAttempts !== undefined && entry.attempts.length >= maxAttempts));
}

function recordRoomAttempt(
  limits: Map<string, RoomRateLimit>, userId: string, blockAt?: number
): void {
  const now = Date.now();
  const entry = pruneRoomAttempts(limits, userId, now) ?? { attempts: [], blockedUntil: 0 };
  entry.attempts.push(now);
  if (blockAt !== undefined && entry.attempts.length >= blockAt) {
    entry.blockedUntil = now + RATE_LIMIT_WINDOW_MS;
  }
  limits.set(userId, entry);
}

function failJoin(socket: Socket, message: unknown): void {
  recordRoomAttempt(failedJoinAttempts, socket.data.userId, 5);
  socket.emit("room-error", clientErrorMessage(message));
}

export function rejectInvalidJoin(socket: Socket): void {
  if (isRoomRateLimited(failedJoinAttempts, socket.data.userId)) {
    socket.emit("room-error", RATE_LIMIT_MESSAGE);
    return;
  }
  failJoin(socket, "Invalid room code");
}

export function readRoomCode(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
  const raw = (payload as { roomCode?: unknown }).roomCode;
  if (typeof raw !== "string" || !/^[\t\n\r -~]{1,32}$/.test(raw)) return;
  const code = raw.trim();
  if (/^[A-Za-z0-9]{6}$/.test(code)) return code.toUpperCase();
}

export function readRoomVisibility(payload: unknown): "private" | "public" | Error {
  if (payload === undefined) return "private";
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return new Error("Invalid room settings");
  }
  const { visibility = "private" } = payload as { visibility?: unknown };
  if (visibility === "private" || visibility === "public") return visibility;
  return new Error("Invalid room visibility");
}

// Remove idle users too, even when they never send another event.
setInterval(() => {
  const now = Date.now();
  for (const limits of [failedJoinAttempts, createRoomAttempts]) {
    for (const userId of limits.keys()) {
      pruneRoomAttempts(limits, userId, now);
    }
  }
}, RATE_LIMIT_WINDOW_MS).unref();

// Allowed characters for room codes: uppercase letters and digits (avoiding 0, 1, I, O)
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Format room state for public broadcast.
 * Never exposes user IDs or socket IDs to clients.
 */
export function toRoomState(room: Room): PublicRoomState {
  return {
    visibility: room.visibility ?? "private",
    roomCode: room.roomCode,
    status: room.status,
    hostUsername:
      room.players.find((p) => p.userId === room.hostUserId)?.username ?? "",
    rematchRequired: Boolean(room.awaitingRematch),
    players: room.players.map((p) => ({
      username: p.username,
      rating: p.rating,
      disconnected: Boolean(p.disconnected),
      rematchReady: room.rematchReady?.has(p.userId) ?? false,
    })),
  };
}

/**
 * Find the room that contains the given user ID, if any.
 */
export function getRoomByUserId(userId: string): Room | undefined {
  for (const room of rooms.values()) {
    if (room.players.some((p) => p.userId === userId)) {
      return room;
    }
  }
  return undefined;
}

/**
 * Generate a random 6-character room code.
 * Uses crypto.randomInt and retries if the code already exists.
 */
export function generateRoomCode(): string {
  let code = "";
  do {
    code = "";
    for (let i = 0; i < 6; i++) {
      const idx = crypto.randomInt(0, CODE_CHARS.length);
      code += CODE_CHARS[idx];
    }
  } while (rooms.has(code) || pendingRoomCodes.has(code));
  return code;
}

/**
 * Handle "create-room" event.
 */
export async function handleCreateRoom(io: Server, socket: Socket, payload?: { visibility?: unknown }): Promise<void> {
  const userId = socket.data.userId;
  const username = socket.data.username;

  if (isRoomRateLimited(createRoomAttempts, userId, 10)) {
    socket.emit("room-error", RATE_LIMIT_MESSAGE);
    return;
  }
  recordRoomAttempt(createRoomAttempts, userId);
  const visibility = readRoomVisibility(payload);
  if (visibility instanceof Error) {
    socket.emit("room-error", visibility.message);
    return;
  }

  // A player can only be in one room at a time
  const existingRoom = getRoomByUserId(userId);
  if (existingRoom) {
    socket.emit("room-error", existingRoom.status === "playing"
      ? "You are already in a match. Leave it first."
      : "You already have an open room. Leave it first.");
    return;
  }

  if (rooms.size + pendingRoomCodes.size >= MAX_ROOMS) {
    socket.emit("room-error", "The arena is full. Try again later.");
    return;
  }

  const roomCode = generateRoomCode();
  const room: Room = {
    visibility,
    roomCode,
    hostUserId: userId,
    players: [
      {
        userId,
        username,
        socketId: socket.id,
        rating: socket.data.rating,
      },
    ],
    status: "waiting",
  };

  pendingRoomCodes.add(roomCode);
  try {
    await createReservation(room);
    // The socket may have disconnected while its reservation was being saved.
    if (!socket.connected) {
      await releaseReservation(room, userId);
      await publishRooms(io);
      return;
    }
    rooms.set(roomCode, room);
  } finally {
    pendingRoomCodes.delete(roomCode);
  }
  scheduleOpenRoomExpiry(io, room);
  socket.join(roomCode);

  socket.emit("room-created", { roomCode });
  io.to(roomCode).emit("room-state", toRoomState(room));
  await publishRooms(io);
}

/**
 * Handle "join-room" event.
 */
export async function handleJoinRoom(
  io: Server,
  socket: Socket,
  payload: { roomCode?: string },
  publicOnly = false,
): Promise<void> {
  const userId = socket.data.userId;
  const username = socket.data.username;

  if (isRoomRateLimited(failedJoinAttempts, userId)) {
    socket.emit("room-error", RATE_LIMIT_MESSAGE);
    return;
  }

  // Validate incoming payload
  const code = readRoomCode(payload);
  if (!code) {
    failJoin(socket, "Invalid room code");
    return;
  }

  // Check if player is already in a room
  const existingRoom = getRoomByUserId(userId);
  if (existingRoom) {
    failJoin(socket, existingRoom.status === "playing"
      ? "You are already in a match. Leave it first."
      : "You already have an open room. Leave it first.");
    return;
  }

  const room = rooms.get(code);
  if (!room) {
    failJoin(socket, "Room not available");
    return;
  }

  if (room.players.length >= 2) {
    failJoin(socket, "Room not available");
    return;
  }

  if (room.status === "playing") {
    failJoin(socket, "The match is still finishing");
    return;
  }
  if (room.players.some((p) => p.userId === room.hostUserId && p.disconnected) ||
      (publicOnly && room.visibility !== "public")) {
    failJoin(socket, "Room is no longer available");
    return;
  }

  const { data, error } = await supabaseAdmin.rpc("reserve_room_slot", {
    p_player: userId, p_code: code, p_public_only: publicOnly,
  });
  if (error || !data) {
    console.error("Room join failed:", describeError(error ?? "No reservation returned"));
    failJoin(socket, error ?? "Room is full or no longer available");
    await publishRooms(io);
    return;
  }
  if (!socket.connected || rooms.get(code) !== room || room.players.length >= 2) {
    await releaseReservation({ ...room, reservationId: (data as WaitingMatch).id }, userId);
    if (rooms.get(code) === room && room.players.length === 1) {
      await resetOpenRoomDeadline(room);
      scheduleOpenRoomExpiry(io, room);
    }
    failJoin(socket, "Room is no longer available");
    await publishRooms(io);
    return;
  }

  // Add guest player to room
  room.players.push({
    userId,
    username,
    socketId: socket.id,
    rating: socket.data.rating,
  });
  room.status = "ready";
  room.readyExpiresAt = Date.parse((data as WaitingMatch).expires_at);
  clearOpenRoomTimer(room);
  delete room.openExpiresAt;

  socket.join(code);
  socket.emit("room-joined", { roomCode: code });
  io.to(code).emit("room-state", toRoomState(room));
  await publishRooms(io);
}

/**
 * Handle "leave-room" or disconnect event.
 */
export async function handleLeaveRoom(
  io: Server,
  socket: Socket,
  isDisconnect: boolean = false,
): Promise<void> {
  const userId = socket.data.userId;
  const room = getRoomByUserId(userId);

  if (!room) {
    if (!isDisconnect) {
      socket.emit("room-error", "You are not in a room");
    }
    return;
  }

  const player = room.players.find((p) => p.userId === userId);
  // A late disconnect from an old socket must not affect a restored player.
  if (!player || player.socketId !== socket.id) return;

  if (isDisconnect) {
    if (player.disconnected) return;
    player.disconnected = true;
    io.to(room.roomCode).emit("room-state", toRoomState(room));
    if (room.ending) return;

    player.disconnectDeadline = Date.now() + DISCONNECT_GRACE_MS;
    const timers = (room.graceTimers ??= new Map());
    const timer = setTimeout(async () => {
      try {
        if (rooms.get(room.roomCode) !== room || timers.get(userId) !== timer ||
            !player.disconnected) return;
        timers.delete(userId);

        if (room.status !== "playing") {
          await removeOfflinePlayer(io, room, userId);
          return;
        }

        // A disconnect can also happen while the match-start database write waits.
        if (!room.matchId) {
          clearGraceTimers(room);
          for (const offline of [...room.players]) {
            if (!offline.disconnected) continue;
            if (room.reservationId) (room.pendingLeaves ??= new Set()).add(offline.userId);
            else await removeOfflinePlayer(io, room, offline.userId);
          }
          return;
        }
        const opponent = room.players.find((p) => p.userId !== userId);
        await endMatch(io, room, opponent?.disconnected
          ? { type: "abandoned" }
          : { type: "forfeit", leaverUserId: userId });
      } catch (error) {
        console.error(error instanceof Error ? error.message : "Disconnect cleanup failed");
      }
    }, DISCONNECT_GRACE_MS);
    timers.set(userId, timer);
    const opponent = room.players.find((p) => p.userId !== userId);
    if (opponent) io.to(opponent.socketId).emit("opponent-disconnected", { seconds: DISCONNECT_GRACE_MS / 1000 });
    if (room.hostUserId === userId && room.status !== "playing") {
      // Hide the room while retaining membership through the grace period.
      await setHostAvailability(room, false);
      if (room.visibility) await publishRooms(io);
    }
    return;
  }

  if (room.status === "playing" && room.matchId) {
    (room.pendingLeaves ??= new Set()).add(userId);
    await endMatch(io, room, { type: "forfeit", leaverUserId: userId });
    // Completion owns cleanup, including leaves queued during a database retry.
    return;
  }
  if (room.status === "playing" && room.reservationId) {
    // Match activation may already be committing. Completion owns the release
    // once its ID is known, rather than racing a guest-slot release against it.
    (room.pendingLeaves ??= new Set()).add(userId);
    return;
  }

  await removeRoomPlayer(io, room, userId);
}

async function removeOfflinePlayer(io: Server, room: Room, userId: string): Promise<void> {
  if (rooms.get(room.roomCode) !== room ||
      !room.players.find((p) => p.userId === userId)?.disconnected) return;
  try { await removeRoomPlayer(io, room, userId); }
  catch (error) {
    console.error(error);
    const timer = setTimeout(() => { void removeOfflinePlayer(io, room, userId); }, 3000);
    (room.graceTimers ??= new Map()).set(userId, timer);
  }
}

/** Rebuild waiting membership from PostgreSQL before enabling matchmaking. */
export async function recoverWaitingRooms(io: Server): Promise<void> {
  const { error: expiredError } = await supabaseAdmin.rpc("expire_waiting_rooms");
  if (expiredError) throw new Error(`Waiting-room expiry failed: ${describeError(expiredError)}. Verify the public-room migration is applied`);
  const { data, error } = await supabaseAdmin.from("matches")
    .select("id, room_code, player1_id, player2_id, problem_id, visibility, expires_at, open_expires_at, host:profiles!matches_player1_id_fkey(username,rating), guest:profiles!matches_player2_id_fkey(username,rating)")
    .eq("status", "waiting").not("room_code", "is", null).limit(500);
  if (error) throw new Error(`Waiting-room recovery query failed: ${describeError(error)}`);
  const recovered: Room[] = [];
  for (const row of data ?? []) {
    const host = row.host as unknown as { username: string; rating: number };
    const guest = row.guest as unknown as { username: string; rating: number } | null;
    const room: Room = {
      roomCode: row.room_code, hostUserId: row.player1_id,
      visibility: row.visibility, reservationId: row.id, problemId: row.problem_id,
      status: row.player2_id ? "ready" : "waiting",
      readyExpiresAt: row.player2_id ? Date.parse(row.expires_at) : undefined,
      openExpiresAt: row.open_expires_at ? Date.parse(row.open_expires_at) : undefined,
      players: [{ userId: row.player1_id, ...host, socketId: "", disconnected: true }],
    };
    if (row.player2_id && guest) room.players.push({
      userId: row.player2_id, ...guest, socketId: "", disconnected: true,
    });
    const { error: updateError } = await supabaseAdmin.from("matches").update({
      host_available: false,
      ...(row.player2_id ? {} : { expires_at: new Date(Date.now() + DISCONNECT_GRACE_MS).toISOString() }),
    }).eq("id", row.id).eq("status", "waiting");
    if (updateError) throw new Error(`Waiting-room recovery update failed: ${describeError(updateError)}`);
    recovered.push(room);
  }
  // Do not publish a partially recovered cache or leave grace timers behind
  // when a later database operation fails and initialization must retry.
  for (const room of recovered) {
    const previous = rooms.get(room.roomCode);
    if (previous) {
      clearGraceTimers(previous);
      clearOpenRoomTimer(previous);
    }
    rooms.set(room.roomCode, room);
    scheduleOpenRoomExpiry(io, room);
    room.graceTimers = new Map();
    for (const player of room.players) {
      player.disconnectDeadline = Date.now() + DISCONNECT_GRACE_MS;
      const timer = setTimeout(() => { void removeOfflinePlayer(io, room, player.userId); }, DISCONNECT_GRACE_MS);
      room.graceTimers.set(player.userId, timer);
    }
  }
}

/** Renew connected hosts' leases, expire abandoned records, and reconcile cache. */
export async function maintainWaitingRooms(io: Server): Promise<void> {
  for (const room of rooms.values()) {
    if (!room.reservationId && room.status === "ready" &&
        room.readyExpiresAt !== undefined && room.readyExpiresAt <= Date.now()) {
      closeExpiredRoom(io, room);
      continue;
    }
    if (room.visibility && !room.reservationId && room.status === "waiting" && !room.awaitingRematch) {
      // A guest can leave a finished round while the database is unavailable.
      // Retry creating the host's next waiting record without reopening history.
      await createReservation(room);
      scheduleOpenRoomExpiry(io, room);
      const host = room.players.find((p) => p.userId === room.hostUserId);
      if (host?.disconnected) await setHostAvailability(room, false);
    }
    if (room.reservationId && room.status === "waiting") {
      // Recover a deadline write that failed after releasing a guest's slot.
      if (room.players.length === 1 && !room.openExpiresAt) {
        await resetOpenRoomDeadline(room);
        scheduleOpenRoomExpiry(io, room);
      }
      const hostAvailable = room.players.some((p) => p.userId === room.hostUserId && !p.disconnected);
      await setHostAvailability(room, hostAvailable);
    }
  }
  const { error } = await supabaseAdmin.rpc("expire_waiting_rooms");
  if (error) throw error;
  const waiting = [...rooms.values()].flatMap((room) =>
    room.reservationId && room.status !== "playing" ? [{ room, id: room.reservationId }] : []);
  for (let offset = 0; offset < waiting.length; offset += 100) {
    const batch = waiting.slice(offset, offset + 100);
    const { data, error: readError } = await supabaseAdmin.from("matches")
      .select("id, status").in("id", batch.map(({ id }) => id));
    if (readError) throw readError;
    const live = new Set((data ?? []).filter((row) => row.status !== "finished").map((row) => row.id));
    for (const { room, id } of batch) {
      if (room.reservationId === id && room.status !== "playing" && !live.has(id)) closeExpiredRoom(io, room);
    }
  }
  await publishRooms(io);
}

/** Remove a player only after any active match has been saved. */
export async function removeRoomPlayer(io: Server, room: Room, userId: string): Promise<void> {
  const existing = room.removals?.get(userId);
  if (existing) {
    await existing;
    return;
  }
  const operation = removePlayer(io, room, userId);
  (room.removals ??= new Map()).set(userId, operation);
  let activated: boolean | void;
  try { activated = await operation; }
  finally { room.removals?.delete(userId); }
  if (activated) await endMatch(io, room, { type: "forfeit", leaverUserId: userId });
}

async function removePlayer(io: Server, room: Room, userId: string): Promise<boolean | void> {
  if (rooms.get(room.roomCode) !== room) return;
  const player = room.players.find((p) => p.userId === userId);
  if (!player) return;
  if (room.reservationId) {
    const reservationId = room.reservationId;
    const released = await releaseReservation(room, userId);
    if (rooms.get(room.roomCode) !== room || room.reservationId !== reservationId) return;
    if (!released) {
      const { data, error } = await supabaseAdmin.from("matches")
        .select("id, status, problem_id, started_at").eq("id", reservationId).maybeSingle();
      if (error) throw error;
      if (rooms.get(room.roomCode) !== room || room.reservationId !== reservationId) return;
      if (data?.status === "in_progress") {
        room.status = "playing";
        room.matchId = data.id;
        room.problemId = data.problem_id;
        room.endsAt = Date.parse(data.started_at) + MATCH_TIME_LIMIT_SECONDS * 1000;
        (room.pendingLeaves ??= new Set()).add(userId);
        return true;
      }
    }
  }
  const socket = io.sockets.sockets.get(player.socketId);
  // Consent never carries over to a different opponent.
  delete room.awaitingRematch;
  delete room.rematchReady;
  const isHost = room.hostUserId === userId;

  if (isHost) {
    // Host leaves: notify guest and delete the room
    clearOpenRoomTimer(room);
    clearGraceTimers(room);
    const guest = room.players.find((p) => p.userId !== userId);
    if (guest) {
      io.to(guest.socketId).emit("room-closed", {
        reason: "Host left",
        hostUsername: player.username,
      });
      const guestSocket = io.sockets.sockets.get(guest.socketId);
      guestSocket?.leave(room.roomCode);
    }

    socket?.leave(room.roomCode);
    rooms.delete(room.roomCode);
  } else {
    // Guest leaves: reset room status to waiting and broadcast updated state
    const timer = room.graceTimers?.get(userId);
    if (timer) clearTimeout(timer);
    room.graceTimers?.delete(userId);
    room.players = room.players.filter((p) => p.userId !== userId);
    room.status = "waiting";
    delete room.readyExpiresAt;
    // A guest leaving a completed round gives the host a fresh reservation.
    socket?.leave(room.roomCode);
    if (!room.reservationId && room.visibility) {
      try {
        await createReservation(room);
        if (room.players.some((p) => p.userId === room.hostUserId && p.disconnected)) {
          await setHostAvailability(room, false);
        }
      } catch {
        io.to(room.roomCode).emit("room-error", "Could not reopen room. Retrying…");
      }
    } else if (room.reservationId && room.visibility) {
      await resetOpenRoomDeadline(room);
    }
    scheduleOpenRoomExpiry(io, room);
    io.to(room.roomCode).emit("room-state", toRoomState(room));
    // Match setup may have been cancelled while the remaining host was offline.
    for (const offline of [...room.players]) {
      if (offline.disconnected && (!room.visibility ||
          (offline.disconnectDeadline !== undefined && offline.disconnectDeadline <= Date.now()))) {
        await removeRoomPlayer(io, room, offline.userId);
      }
    }
  }
  if (room.visibility) await publishRooms(io);
}
