import { Server, Socket } from "socket.io";
import { getRoomByUserId } from "./rooms";

export function handleStartMatch(io: Server, socket: Socket): void {
  const userId = socket.data.userId;
  const room = getRoomByUserId(userId);

  // Guard 1: the sender must be in a room.
  // This one goes first, because the other guards use "room".
  if (!room) {
    socket.emit("room-error", "You are not in a room");
    return;
  }

  // Guard 2: only the host can start the match.
  if (room.hostUserId !== userId) {
    socket.emit("room-error", "Only the host can start the match");
    return;
  }

  // Guard 3: the room needs both players.
  if (room.players.length < 2) {
    socket.emit("room-error", "Waiting for an opponent");
    return;
  }

  // Guard 4: don't start the same match twice.
  if (room.status === "playing") {
    socket.emit("room-error", "The match already started");
    return;
  }

  // All guards passed, so it is safe to start.
  room.status = "playing";
  io.to(room.roomCode).emit("match-starting", { roomCode: room.roomCode });
}