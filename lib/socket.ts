import { io, Socket } from "socket.io-client";
import { createClient } from "@/lib/supabase/client";

const URL = process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:4000";

// Create the socket once but do NOT auto-connect.
// Resolve a fresh session token on every initial connection and reconnection.
const socket: Socket = io(URL, {
  autoConnect: false,
});

socket.auth = (cb) => {
  const supabase = createClient();
  supabase.auth.getSession()
    .then(({ data }) => cb({ token: data.session?.access_token }))
    .catch(() => cb({}));
};

export { socket };
