import crypto from "crypto";
import { Server, Socket } from "socket.io";
import { endMatch } from "./finish";

export interface RoomPlayer {
  userId: string;
  username: string;
  socketId: string;
}

export type RoomStatus = "waiting" | "ready" | "playing";

export interface Room {
  roomCode: string;
  hostUserId: string;
  players: RoomPlayer[];
  status: RoomStatus;
  matchId?: string;
  problemId?: string;
  endsAt?: number;
  ending?: boolean;
  matchTimer?: ReturnType<typeof setTimeout>;
}

export interface PublicRoomState {
  roomCode: string;
  status: RoomStatus;
  hostUsername: string;
  players: { username: string }[];
}

// In-memory room store: roomCode -> Room
export const rooms = new Map<string, Room>();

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
    players: room.players.map((p) => ({ username: p.username })),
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

  // A player can only be in one room at a time
  if (getRoomByUserId(userId)) {
    socket.emit("room-error", "You are already in a room");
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

  // Validate incoming payload
  if (!payload || typeof payload.roomCode !== "string") {
    socket.emit("room-error", "Invalid room code");
    return;
  }

  const code = payload.roomCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    socket.emit("room-error", "Invalid room code");
    return;
  }

  // Check if player is already in a room
  if (getRoomByUserId(userId)) {
    socket.emit("room-error", "You are already in a room");
    return;
  }

  const room = rooms.get(code);
  if (!room) {
    socket.emit("room-error", "Room not found");
    return;
  }

  if (room.players.length >= 2) {
    socket.emit("room-error", "Room is full");
    return;
  }

  // Add guest player to room
  room.players.push({
    userId,
    username,
    socketId: socket.id,
  });
  room.status = "ready";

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

  if (room.status === "playing") {
    await endMatch(io, room, { type: "forfeit", leaverUserId: userId });
  }

  const isHost = room.hostUserId === userId;

  if (isHost) {
    // Host leaves: notify guest and delete the room
    const guest = room.players.find((p) => p.userId !== userId);
    if (guest) {
      io.to(guest.socketId).emit("room-closed", {
        reason: "Host left",
        hostUsername: socket.data.username,
      });
      const guestSocket = io.sockets.sockets.get(guest.socketId);
      guestSocket?.leave(room.roomCode);
    }

    socket.leave(room.roomCode);
    rooms.delete(room.roomCode);
  } else {
    // Guest leaves: reset room status to waiting and broadcast updated state
    room.players = room.players.filter((p) => p.userId !== userId);
    room.status = "waiting";
    socket.leave(room.roomCode);
    io.to(room.roomCode).emit("room-state", toRoomState(room));
  }
}
