import { Server } from "socket.io";
import { connectedUsers, monitorSocketSession } from "./auth";
import { handleCreateRoom, handleJoinRoom, handleLeaveRoom, getRoomByUserId, resumeRoom, toRoomState } from "./rooms";
import { handleStartMatch, handleRematch } from "./match";
import { handleSubmitCode } from "./submit";
import { DISCOVERY_CHANNEL, publishRooms } from "./discovery";
import { clientErrorMessage } from "./client-errors";
import { describeError } from "./errors";

const MAX_ROOM_OPERATIONS = 16;
const DISCOVERY_COOLDOWN_MS = 1000;

export function registerRoomHandlers(io: Server): void {
  // Serialize membership operations per verified identity, including reconnects.
  const userOperations = new Map<string, Promise<void>>();
  const pendingOperations = new Map<string, number>();
  io.on("connection", (socket) => {
    const userId: string = socket.data.userId;
    const existing = connectedUsers.get(userId);
    if (existing && io.sockets.sockets.has(existing)) {
      socket.disconnect(true);
      return;
    }
    connectedUsers.set(userId, socket.id);
    let nextQueueNotice = 0;
    const enqueue = (operation: () => Promise<void>, internal = false, allowDisconnected = false) => {
      const pending = pendingOperations.get(userId) ?? 0;
      if (!internal && pending >= MAX_ROOM_OPERATIONS) {
        if (Date.now() >= nextQueueNotice) {
          nextQueueNotice = Date.now() + DISCOVERY_COOLDOWN_MS;
          socket.emit("room-error", "Too many attempts. Wait a minute.");
        }
        return;
      }
      pendingOperations.set(userId, pending + 1);
      const next = (userOperations.get(userId) ?? Promise.resolve()).then(async () => {
        if (!allowDisconnected && !socket.connected) return;
        await operation();
      }).catch((error) => {
        console.error(describeError(error));
        socket.emit("room-error", clientErrorMessage(error));
        // A failed persistent leave must restore the optimistic client view.
        const room = getRoomByUserId(userId);
        if (socket.connected && room?.players.some((p) => p.socketId === socket.id)) {
          socket.emit("room-state", toRoomState(room));
          if (room.status === "playing" && room.matchStarting) {
            socket.emit("match-starting", { ...room.matchStarting, serverNow: Date.now() });
          }
        }
      }).finally(() => {
        const remaining = (pendingOperations.get(userId) ?? 1) - 1;
        if (remaining) pendingOperations.set(userId, remaining);
        else pendingOperations.delete(userId);
        if (userOperations.get(userId) === next) userOperations.delete(userId);
      });
      userOperations.set(userId, next);
    };
    enqueue(async () => {
      await resumeRoom(io, socket);
      if (!getRoomByUserId(userId)) socket.emit("room-reset");
    }, true);
    let discoveryPending = false;
    let nextDiscoveryAt = 0;
    socket.on("rooms:get", () => {
      if (discoveryPending || Date.now() < nextDiscoveryAt) return;
      discoveryPending = true;
      void socket.join(DISCOVERY_CHANNEL);
      void publishRooms(io, socket).finally(() => {
        discoveryPending = false;
        nextDiscoveryAt = Date.now() + DISCOVERY_COOLDOWN_MS;
      }).catch(console.error);
    });
    socket.on("create-room", (payload) => enqueue(() => handleCreateRoom(io, socket, payload)));
    socket.on("join-room", (payload) => enqueue(() => handleJoinRoom(io, socket, payload)));
    socket.on("join-public-room", (payload) => enqueue(() => handleJoinRoom(io, socket, payload, true)));
    socket.on("leave-room", () => enqueue(() => handleLeaveRoom(io, socket)));
    socket.on("start-match", () => enqueue(() => handleStartMatch(io, socket)));
    socket.on("request-rematch", () => enqueue(() => handleRematch(io, socket)));
    // Judging must not block disconnects or other membership operations.
    socket.on("submit-code", (payload) => {
      void handleSubmitCode(io, socket, payload).catch(console.error);
    });
    socket.on("disconnect", () => {
      if (connectedUsers.get(userId) === socket.id) connectedUsers.delete(userId);
      enqueue(() => handleLeaveRoom(io, socket, true), true, true);
    });
    monitorSocketSession(socket);
  });

}
