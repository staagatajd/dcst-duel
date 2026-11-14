import { Server } from "socket.io";
import { connectedUsers } from "./auth";
import { handleCreateRoom, handleJoinRoom, handleLeaveRoom, getRoomByUserId, resumeRoom, toRoomState } from "./rooms";
import { handleStartMatch, handleRematch } from "./match";
import { handleSubmitCode } from "./submit";
import { DISCOVERY_CHANNEL, publishRooms } from "./discovery";
import { clientErrorMessage } from "./client-errors";
import { describeError } from "./errors";

export function registerRoomHandlers(io: Server): void {
  // Serialize membership operations per verified identity, including reconnects.
  const userOperations = new Map<string, Promise<void>>();
  io.on("connection", (socket) => {
    const userId: string = socket.data.userId;
    const existing = connectedUsers.get(userId);
    if (existing && io.sockets.sockets.has(existing)) {
      socket.disconnect(true);
      return;
    }
    connectedUsers.set(userId, socket.id);
    const enqueue = (operation: () => Promise<void>, allowDisconnected = false) => {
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
      });
      userOperations.set(userId, next);
      void next.then(() => { if (userOperations.get(userId) === next) userOperations.delete(userId); });
    };
    enqueue(async () => {
      await resumeRoom(io, socket);
      if (!getRoomByUserId(userId)) socket.emit("room-reset");
    });
    let discoveryPending = false;
    socket.on("rooms:get", () => {
      if (discoveryPending) return;
      discoveryPending = true;
      void socket.join(DISCOVERY_CHANNEL);
      void publishRooms(io, socket).finally(() => { discoveryPending = false; });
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
      enqueue(() => handleLeaveRoom(io, socket, true), true);
    });
  });

}
