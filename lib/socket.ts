import { io, Socket } from "socket.io-client";

const URL = process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:4000";

// Create the socket once but do NOT auto-connect.
// Caller must set socket.auth.token then call socket.connect().
const socket: Socket = io(URL, {
  autoConnect: false,
});

export { socket };
