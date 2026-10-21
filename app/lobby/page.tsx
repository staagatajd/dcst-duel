import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { LogoutButton } from "@/components/logout-button";

// Opt out of instant prerendering so the page can read runtime session cookies
export const instant = false;

/**
 * Lobby page: protected route for authenticated users.
 * Redirects to "/" if unauthenticated.
 * Fetches the user's username from the profiles table.
 */
export default async function LobbyPage() {
  const supabase = await createClient();

  // Check if a user is logged in
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // If no logged-in user, redirect to "/"
  if (!user) {
    redirect("/");
  }

  // Read the username from the profiles table
  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", user.id)
    .single();

  // Fallback to metadata username or a placeholder if the profile trigger hasn't finished
  const username = profile?.username || user.user_metadata?.username || "Player";

  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-md border-border bg-card shadow-xl">
        <CardHeader className="text-center space-y-2 pb-6">
          <CardTitle className="font-title font-extrabold uppercase tracking-[0.12em] text-[2.5rem] sm:text-[3.25rem] leading-none text-foreground select-none">
            Lobby
          </CardTitle>
          <CardDescription className="font-mono font-normal text-sm sm:text-base leading-relaxed text-foreground mt-2">
            Welcome, <span className="font-semibold text-primary font-mono">{username}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <LogoutButton />
        </CardContent>
      </Card>
    </div>
  );
}
