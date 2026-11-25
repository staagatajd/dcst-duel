import http from "http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { authMiddleware } from "./auth";
import { recoverWaitingRooms, maintainWaitingRooms } from "./rooms";
import { cancelStaleMatches } from "./cleanup";
import { registerRoomHandlers } from "./socket-handlers";
import { resolvePort, startBackend, type StartupState } from "./startup";
import { describeError } from "./errors";
import { createConnectionLimiter, resolveClientIp } from "./connection-limit";
import * as textParser from "./text-socket-parser";
import { allowsSocketOrigin, resolveClientOrigins } from "./client-origins";

const app = express();
let startup: StartupState | undefined;

const allowedOrigins = resolveClientOrigins(process.env.CLIENT_ORIGINS, process.env.NODE_ENV === "production");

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
app.get("/ready", (_req, res) => {
  const ready = startup?.isReady() ?? false;
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "recovering" });
});

const httpServer = http.createServer(app);

// Socket.IO server configured with identical CORS origins
const io = new Server(httpServer, {
  parser: textParser,
  maxHttpBufferSize: textParser.MAX_SOCKET_PACKET_BYTES,
  pingInterval: 10000,
  pingTimeout: 8000,
  cors: {
    origin: allowedOrigins,
  },
  allowRequest: (request, done) => {
    const allowed = allowsSocketOrigin(request.headers, allowedOrigins);
    done(allowed ? null : "Origin not allowed", allowed);
  },
});
// Engine.IO calls allowRequest on new sessions. Also check WebSocket upgrades on existing sessions.
io.engine.use((request: http.IncomingMessage, _response: http.ServerResponse, next: (error?: Error) => void) => {
  if (request.headers.upgrade && !allowsSocketOrigin(request.headers, allowedOrigins)) {
    return next(new Error("Origin not allowed"));
  }
  next();
});

// Authenticate socket connections with Supabase JWT
io.use((_socket, next) => {
  if (!startup?.isReady()) {
    next(Object.assign(new Error("Matchmaking is recovering. Please try again shortly."), {
      data: { retryable: true },
    }));
    return;
  }
  next();
});
const allowConnection = createConnectionLimiter();
const trustProxy = process.env.TRUST_PROXY;
io.use((socket, next) => {
  if (!allowConnection(resolveClientIp(socket.handshake, trustProxy))) {
    return next(new Error("Too many attempts. Wait a minute."));
  }
  next();
});
io.use(authMiddleware);

registerRoomHandlers(io);

async function startServer(): Promise<void> {
  startup = await startBackend(httpServer, {
    port: resolvePort(process.env.PORT),
    initialize: async () => {
      console.log("Cleaning up orphaned matches");
      await cancelStaleMatches();
      console.log("Recovering waiting rooms");
      await recoverWaitingRooms(io);
    },
    maintain: () => maintainWaitingRooms(io),
    cleanup: () => cancelStaleMatches(20),
  });
}

void startServer().catch((error) => {
  console.error(`Server startup failed: ${describeError(error)}`);
  process.exitCode = 1;
});
