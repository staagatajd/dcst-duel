import crypto from "crypto";
import { Server, Socket } from "socket.io";
import { endMatch } from "./finish";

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
  roundNumber: number;
  problem: {
    title: string;
    description: string;
    samples: { input: string; expectedOutput: string }[];
  };
  endsAt: number;
}

export interface Room {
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
  matchTimer?: ReturnType<typeof setTimeout>;
  graceTimers?: Map<string, ReturnType<typeof setTimeout>>;
  matchStarting?: MatchStartingPayload;
  pendingLeaves?: Set<string>;
  awaitingRematch?: boolean;
  rematchReady?: Set<string>;
}

export interface PublicRoomState {
  roomCode: string;
  status: RoomStatus;
  hostUsername: string;
  rematchRequired: boolean;
  players: { username: string; rating?: number; rematchReady: boolean }[];
}

// In-memory room store: roomCode -> Room
export const rooms = new Map<string, Room>();

const DISCONNECT_GRACE_MS = 25_000;

export function clearGraceTimers(room: Room): void {
  for (const timer of room.graceTimers?.values() ?? []) clearTimeout(timer);
  room.graceTimers?.clear();
  delete room.graceTimers;
  for (const player of room.players) delete player.disconnectDeadline;
}

/** Restore membership using only the identity verified by authMiddleware. */
export function resumeRoom(io: Server, socket: Socket): void {
  const room = getRoomByUserId(socket.data.userId);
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

function failJoin(socket: Socket, message: string): void {
  recordRoomAttempt(failedJoinAttempts, socket.data.userId, 5);
  socket.emit("room-error", message);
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
    roomCode: room.roomCode,
    status: room.status,
    hostUsername:
      room.players.find((p) => p.userId === room.hostUserId)?.username ?? "",
    rematchRequired: Boolean(room.awaitingRematch),
    players: room.players.map((p) => ({
      username: p.username,
      rating: p.rating,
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
  } while (rooms.has(code));
  return code;
}

/**
 * Handle "create-room" event.
 */
export function handleCreateRoom(io: Server, socket: Socket): void {
  const userId = socket.data.userId;
  const username = socket.data.username;

  if (isRoomRateLimited(createRoomAttempts, userId, 10)) {
    socket.emit("room-error", RATE_LIMIT_MESSAGE);
    return;
  }
  recordRoomAttempt(createRoomAttempts, userId);

  // A player can only be in one room at a time
  if (getRoomByUserId(userId)) {
    socket.emit("room-error", "You are already in a room");
    return;
  }

  if (rooms.size >= 500) {
    socket.emit("room-error", "The arena is full. Try again later.");
    return;
  }

  const roomCode = generateRoomCode();
  const room: Room = {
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

  rooms.set(roomCode, room);
  socket.join(roomCode);

  socket.emit("room-created", { roomCode });
  io.to(roomCode).emit("room-state", toRoomState(room));
}

/**
 * Handle "join-room" event.
 */
export function handleJoinRoom(
  io: Server,
  socket: Socket,
  payload: { roomCode?: string },
): void {
  const userId = socket.data.userId;
  const username = socket.data.username;

  if (isRoomRateLimited(failedJoinAttempts, userId)) {
    socket.emit("room-error", RATE_LIMIT_MESSAGE);
    return;
  }

  // Validate incoming payload
  if (!payload || typeof payload.roomCode !== "string") {
    failJoin(socket, "Invalid room code");
    return;
  }

  const code = payload.roomCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    failJoin(socket, "Invalid room code");
    return;
  }

  // Check if player is already in a room
  if (getRoomByUserId(userId)) {
    failJoin(socket, "You are already in a room");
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

  // Add guest player to room
  room.players.push({
    userId,
    username,
    socketId: socket.id,
    rating: socket.data.rating,
  });
  room.status = "ready";

  failedJoinAttempts.delete(userId);
  socket.join(code);
  socket.emit("room-joined", { roomCode: code });
  io.to(code).emit("room-state", toRoomState(room));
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

  if (isDisconnect && room.status === "playing") {
    if (player.disconnected) return;
    player.disconnected = true;
    if (room.ending) return;

    player.disconnectDeadline = Date.now() + DISCONNECT_GRACE_MS;
    const timers = (room.graceTimers ??= new Map());
    const timer = setTimeout(async () => {
      if (rooms.get(room.roomCode) !== room || timers.get(userId) !== timer ||
          room.status !== "playing" || !player.disconnected) return;
      timers.delete(userId);

      // A disconnect can also happen while the match-start database write waits.
      if (!room.matchId) {
        clearGraceTimers(room);
        for (const offline of [...room.players]) {
          if (offline.disconnected) removeRoomPlayer(io, room, offline.userId);
        }
        return;
      }
      const opponent = room.players.find((p) => p.userId !== userId);
      try {
        await endMatch(io, room, opponent?.disconnected
          ? { type: "abandoned" }
          : { type: "forfeit", leaverUserId: userId });
      } catch (error) {
        console.error(error instanceof Error ? error.message : "Disconnect cleanup failed");
      }
    }, DISCONNECT_GRACE_MS);
    timers.set(userId, timer);
    const opponent = room.players.find((p) => p.userId !== userId);
    if (opponent) io.to(opponent.socketId).emit("opponent-disconnected", { seconds: 25 });
    return;
  }

  if (room.status === "playing" && room.matchId) {
    (room.pendingLeaves ??= new Set()).add(userId);
    await endMatch(io, room, { type: "forfeit", leaverUserId: userId });
    // Completion owns cleanup, including leaves queued during a database retry.
    return;
  }

  removeRoomPlayer(io, room, userId);
}

/** Remove a player only after any active match has been saved. */
export function removeRoomPlayer(io: Server, room: Room, userId: string): void {
  if (rooms.get(room.roomCode) !== room) return;
  const player = room.players.find((p) => p.userId === userId);
  if (!player) return;
  const socket = io.sockets.sockets.get(player.socketId);
  // Consent never carries over to a different opponent.
  delete room.awaitingRematch;
  delete room.rematchReady;
  const isHost = room.hostUserId === userId;

  if (isHost) {
    // Host leaves: notify guest and delete the room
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
    socket?.leave(room.roomCode);
    io.to(room.roomCode).emit("room-state", toRoomState(room));
    // Match setup may have been cancelled while the remaining host was offline.
    for (const offline of [...room.players]) {
      if (offline.disconnected) removeRoomPlayer(io, room, offline.userId);
    }
  }
}
