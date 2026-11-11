import { Socket } from "socket.io";
import { createClient } from "@supabase/supabase-js";

// Read Supabase configuration from environment variables
const supabaseUrl = process.env.SUPABASE_URL || "";
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || "";

// Base Supabase client used to verify user tokens
const supabase = createClient(supabaseUrl, supabasePublishableKey);

// Map to track active user socket connections: userId -> socketId
export const connectedUsers = new Map<string, string>();

/**
 * Socket.IO authentication middleware.
 * Verifies Supabase access token, loads username from profiles, and prevents duplicate connections.
 */
export async function authMiddleware(
  socket: Socket,
  next: (err?: Error) => void
) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token || typeof token !== "string") {
      return next(new Error("Unauthorized"));
    }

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

    return next();
  } catch (_err) {
    return next(new Error("Unauthorized"));
  }
}
