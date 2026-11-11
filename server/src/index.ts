import http from "http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { authMiddleware, connectedUsers } from "./auth";
import {
  handleCreateRoom,
  handleJoinRoom,
  handleLeaveRoom,
  getRoomByUserId,
  resumeRoom,
} from "./rooms";
import { handleStartMatch, handleRematch } from "./match";
import { handleSubmitCode } from "./submit";
import { cancelStaleMatches } from "./cleanup";

const app = express();

// Parse CLIENT_ORIGINS: comma-separated list, default http://localhost:3000
const rawOrigins = process.env.CLIENT_ORIGINS || "http://localhost:3000";
const allowedOrigins = rawOrigins
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// CORS middleware: only allow configured origins, no wildcard
app.use(
  cors({
    origin: allowedOrigins,
  })
);

// Health check endpoint
app.get("/", (_req, res) => {
  res.send("DCST Duel server is running");
});

const httpServer = http.createServer(app);

// Socket.IO server configured with identical CORS origins
const io = new Server(httpServer, {
  pingInterval: 10000,
  pingTimeout: 8000,
  cors: {
    origin: allowedOrigins,
  },
});

// Authenticate socket connections with Supabase JWT
io.use(authMiddleware);

// Socket connection handling
io.on("connection", (socket) => {
  const userId = socket.data.userId;

  // Track the active socket connection for this user
  connectedUsers.set(userId, socket.id);
  resumeRoom(io, socket);

  // Guard: Any event other than create-room and join-room must be ignored
  // with a "room-error" if the sender is not in a room.
  socket.onAny((eventName) => {
    if (
      eventName === "create-room" ||
      eventName === "join-room" ||
      eventName === "leave-room" ||
      eventName === "start-match" ||
      eventName === "request-rematch" ||
      eventName === "submit-code" ||
      eventName === "disconnect" ||
      eventName === "disconnecting"
    ) {
      return;
    }

    const room = getRoomByUserId(socket.data.userId);
    if (!room) {
      socket.emit("room-error", "You are not in a room");
    }
  });

  // Client creates a new room
  socket.on("create-room", () => {
    handleCreateRoom(io, socket);
  });

  // Client joins an existing room by room code
  socket.on("join-room", (payload) => {
    handleJoinRoom(io, socket, payload);
  });

  // Client leaves their current room
  socket.on("leave-room", () => {
    handleLeaveRoom(io, socket, false).catch((err) =>
      console.error(
        "leave-room failed:",
        err instanceof Error ? err.message : String(err)
      )
    );
  });

  // Host starts the match
  socket.on("start-match", () => {
    handleStartMatch(io, socket).catch((err) =>
      console.error(
        "start-match failed:",
        err instanceof Error ? err.message : String(err)
      )
    );
  });

  // Both players can request a rematch after a completed match.
  socket.on("request-rematch", () => {
    handleRematch(io, socket).catch((err) =>
      console.error(err instanceof Error ? err.message : String(err))
    );
  });

  // Client submits code for evaluation
  socket.on("submit-code", (payload) => {
    handleSubmitCode(io, socket, payload).catch((err) =>
      console.error(
        "submit-code failed:",
        err instanceof Error ? err.message : String(err)
      )
    );
  });

  // Playing rooms retain disconnected players for the reconnect grace period.
  socket.on("disconnect", () => {
    if (connectedUsers.get(userId) === socket.id) {
      connectedUsers.delete(userId);
    }
    handleLeaveRoom(io, socket, true).catch((err) =>
      console.error(
        "disconnect failed:",
        err instanceof Error ? err.message : String(err)
      )
    );
  });

  // FUTURE EXTENSIONS:
  // - Video / WebRTC signaling (e.g. "offer", "answer", "ice-candidate") will go here
  // - In-game chat events (e.g. "chat-message") will go here
  // - Match lifecycle, problems, and code judge execution will go here
});

const PORT = Number(process.env.PORT) || 4000;

async function startServer(): Promise<void> {
  try {
    await cancelStaleMatches(20);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Match cleanup failed");
  }

  httpServer.listen(PORT, () => {
    console.log(`DCST Duel server is running on port ${PORT}`);
  });

  setInterval(async () => {
    try {
      await cancelStaleMatches(20);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Match cleanup failed");
    }
  }, 10 * 60 * 1000);
}

void startServer();
