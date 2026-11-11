import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { LobbyUI } from "@/components/lobby-ui";

// Opt out of instant prerendering so the page can read runtime session cookies.
export const instant = false;

/**
 * Lobby page: protected route for authenticated users.
 * Redirects to "/" if no user is logged in.
 * Fetches username, wins, and losses from the profiles table,
 * then hands them to the LobbyUI client component which owns
 * the top bar (with connection status) and all Socket.IO logic.
 */
export default async function LobbyPage() {
  // Auth initialization reads the current time; run it only for a real request.
  await connection();
  const supabase = await createClient();

  // Check if a user is logged in.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Redirect unauthenticated visitors to the auth page.
  if (!user) {
    redirect("/");
  }

  // Read username, wins, losses, and rating from the profiles table for this user.
  const { data: profile } = await supabase
    .from("profiles")
    .select("username, wins, losses, rating")
    .eq("id", user.id)
    .single();

  // Fall back to metadata username or a generic placeholder.
  const username =
    profile?.username || user.user_metadata?.username || "Player";
  const wins = profile?.wins ?? 0;
  const losses = profile?.losses ?? 0;
  const rating = profile?.rating ?? 1000;

  // LobbyUI renders the full page including the top bar with status pill.
  return (
    <LobbyUI
      username={username}
      wins={wins}
      losses={losses}
      rating={rating}
    />
  );
}
