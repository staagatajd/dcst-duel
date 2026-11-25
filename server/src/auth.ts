import { Socket } from "socket.io";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

// Read Supabase configuration from environment variables
const supabaseUrl = process.env.SUPABASE_URL || "";
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || "";

// Base Supabase client used to verify user tokens
const supabase = createClient(supabaseUrl, supabasePublishableKey);

// Map to track active user socket connections: userId -> socketId
export const connectedUsers = new Map<string, string>();
const pendingTokens = new Set<string>();
const activeTokens = new Map<string, Socket>();

/**
 * Socket.IO authentication middleware.
 * Verifies Supabase access token, loads username from profiles, and prevents duplicate connections.
 */
export async function authMiddleware(
  socket: Socket,
  next: (err?: Error) => void
) {
  const token = socket.handshake.auth?.token;
  if (typeof token !== "string" || !token || token.length > 8192) {
    return next(new Error("Unauthorized"));
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  if (pendingTokens.has(tokenHash) || activeTokens.has(tokenHash)) {
    return next(new Error("Already connected in another tab"));
  }
  pendingTokens.add(tokenHash);

  try {
    // Verify access token with Supabase auth
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return next(new Error("Unauthorized"));
    }

    // Check if the user is already connected in another active socket/tab
    const existingSocketId = connectedUsers.get(user.id);
    if (existingSocketId && socket.nsp.sockets.has(existingSocketId)) {
      return next(new Error("Already connected in another tab"));
    }

    // Create a Supabase client that sends the user's token in the Authorization header
    const userClient = createClient(supabaseUrl, supabasePublishableKey, {
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });

    // Read username from profiles table (where id = user.id)
    const { data: profile, error: profileError } = await userClient
      .from("profiles")
      .select("username, rating")
      .eq("id", user.id)
      .single();

    if (profileError || !profile?.username) {
      return next(new Error("Unauthorized"));
    }

    // Save verified userId and username in socket.data (never trust client-sent values)
    socket.data.userId = user.id;
    socket.data.username = profile.username;
    socket.data.rating = profile.rating;
    activeTokens.set(tokenHash, socket);
    const forgetToken = () => {
      if (activeTokens.get(tokenHash) === socket) activeTokens.delete(tokenHash);
      socket.conn.off("close", forgetToken);
    };
    socket.once("disconnect", forgetToken);
    socket.conn.once("close", forgetToken);

    return next();
  } catch (_err) {
    return next(new Error("Unauthorized"));
  } finally {
    pendingTokens.delete(tokenHash);
  }
}
