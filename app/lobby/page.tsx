import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { pressStart2P } from "@/lib/fonts";
import { LogoutButton } from "@/components/logout-button";
import { LobbyUI } from "@/components/lobby-ui";

// Opt out of instant prerendering so the page can read runtime session cookies.
export const instant = false;

/**
 * Lobby page: protected route for authenticated users.
 * Redirects to "/" if no user is logged in.
 * Fetches username, wins, and losses from the profiles table.
 */
export default async function LobbyPage() {
  const supabase = await createClient();

  // Check if a user is logged in.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Redirect unauthenticated visitors to the auth page.
  if (!user) {
    redirect("/");
  }

  // Read username, wins, and losses from the profiles table for this user.
  const { data: profile } = await supabase
    .from("profiles")
    .select("username, wins, losses")
    .eq("id", user.id)
    .single();

  // Fall back to metadata username or a generic placeholder.
  const username =
    profile?.username || user.user_metadata?.username || "Player";
  const wins = profile?.wins ?? 0;
  const losses = profile?.losses ?? 0;

  return (
    /* Full-height flex column: top bar + centred content */
    <div className="flex flex-col min-h-full">

      {/* ── Top bar ──────────────────────────────────────────────────── */}
      <header className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-card">
        {/* DCST DUEL logo — same Press Start 2P font as the auth page */}
        <span
          className={`${pressStart2P.className} text-sm uppercase text-foreground select-none tracking-tight leading-none`}
        >
          DCST Duel
        </span>

        {/* Right side: username + logout */}
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground hidden sm:inline">
            {username}
          </span>
          <LogoutButton />
        </div>
      </header>

      {/* ── Main content ─────────────────────────────────────────────── */}
      <main className="flex flex-1 items-start justify-center px-5 pt-10 pb-10">
        <LobbyUI username={username} wins={wins} losses={losses} />
      </main>
    </div>
  );
}
