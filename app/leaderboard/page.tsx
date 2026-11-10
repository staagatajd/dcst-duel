import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Trophy, Swords } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { ArenaHeader, initials, streakBackground } from "@/components/arena-ui";
import { pressStart2P } from "@/lib/fonts";

export const instant = false;

interface ProfileRecord {
  username: string;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  rated_matches: number;
}

export default async function LeaderboardPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  // Read current user's profile
  const { data: myProfile } = await supabase
    .from("profiles")
    .select("username, rating, wins, losses, draws, rated_matches")
    .eq("id", user.id)
    .single();

  const myUsername =
    myProfile?.username || user.user_metadata?.username || "Player";
  const myRating = myProfile?.rating ?? 1000;
  const myRatedMatches = myProfile?.rated_matches ?? 0;

  // Read top 50 ranked profiles with rated_matches >= 3
  const { data: rankedProfiles } = await supabase
    .from("profiles")
    .select("username, rating, wins, losses, draws, rated_matches")
    .gte("rated_matches", 3)
    .order("rating", { ascending: false })
    .order("wins", { ascending: false })
    .limit(50);

  const profiles: ProfileRecord[] = rankedProfiles ?? [];
  const isListed = profiles.some((p) => p.username === myUsername);
  const matchesNeeded = Math.max(0, 3 - myRatedMatches);

  return (
    <div className="flex flex-col min-h-[100dvh] bg-background">
      {/* ── Arena Header ────────────────────────────────────────── */}
      <ArenaHeader
        centerContent={
          <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-border bg-muted/40 font-mono text-xs text-muted-foreground select-none">
            <Trophy className="size-3.5 text-warning" aria-hidden="true" />
            <span>LEADERBOARD</span>
          </div>
        }
        rightContent={
          <Link
            href="/lobby"
            className="inline-flex items-center justify-center rounded-md border border-border bg-card hover:bg-muted text-xs font-semibold gap-1.5 min-h-[44px] sm:min-h-0 h-8 px-2.5 sm:px-3 text-foreground transition-colors cursor-pointer"
          >
            <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Back to Lobby</span>
          </Link>
        }
      />

      {/* ── Main content area ───────────────────────────────────── */}
      <main className="flex-1 min-h-0 flex flex-col items-center p-4 sm:p-6 lg:p-8 w-full max-w-4xl mx-auto gap-6">
        {/* Page Title */}
        <div className="flex flex-col items-center gap-2 text-center pt-2">
          <div className="flex items-center gap-2.5">
            <Trophy className="size-6 text-warning" aria-hidden="true" />
            <h1
              className={`${pressStart2P.className} text-xl sm:text-2xl text-foreground tracking-wider`}
            >
              HALL OF MASTERS
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Top combatants with at least 3 rated matches.
          </p>
        </div>

        {/* If user is not listed, show card with their rating and required matches */}
        {!isListed && (
          <div
            className="w-full rounded-xl border border-primary/40 bg-card/80 p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col sm:flex-row items-center justify-between gap-4"
            style={streakBackground("--primary", 4)}
          >
            <div className="flex items-center gap-3.5 min-w-0 w-full sm:w-auto">
              <div
                className="size-11 rounded-full flex items-center justify-center font-mono font-bold text-sm shrink-0 border border-primary/60 text-primary-foreground shadow-xs"
                style={{
                  background:
                    "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 65%, black))",
                }}
                aria-hidden="true"
              >
                {initials(myUsername)}
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm sm:text-base text-foreground truncate">
                    {myUsername}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                    You
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {matchesNeeded > 0
                    ? `Play ${matchesNeeded} more rated matches to enter the leaderboard`
                    : "Play more rated matches to climb into the top 50"}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-4 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-border/50">
              <div className="flex flex-col items-start sm:items-end font-mono">
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                  Your Rating
                </span>
                <span className="text-xl sm:text-2xl font-bold text-foreground">
                  {myRating}
                </span>
              </div>
              <Link
                href="/lobby"
                className="inline-flex items-center justify-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold px-3 py-2 min-h-[44px] sm:min-h-0 sm:h-8 shadow-xs gap-1.5 cursor-pointer"
              >
                <Swords className="size-3.5" aria-hidden="true" />
                <span>Duel Now</span>
              </Link>
            </div>
          </div>
        )}

        {/* Empty state when nobody is ranked yet */}
        {profiles.length === 0 ? (
          <div className="w-full flex flex-col items-center justify-center gap-3 p-10 sm:p-14 text-center rounded-xl border border-border bg-card shadow-xs">
            <div className="p-3.5 rounded-full bg-primary/10 border border-primary/25 text-primary">
              <Trophy className="size-8" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1 max-w-sm">
              <h3 className="font-semibold text-base sm:text-lg text-foreground">
                No Ranked Players Yet
              </h3>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                Complete at least 3 rated matches to claim the #1 spot on the arena leaderboard!
              </p>
            </div>
          </div>
        ) : (
          <div className="w-full flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
            {/* Table / Card Header Bar */}
            <div className="flex items-center justify-between px-4 py-3 bg-muted/50 border-b border-border">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                <span className="font-mono text-xs font-semibold text-foreground">
                  Rankings ({profiles.length})
                </span>
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">
                Min 3 matches
              </span>
            </div>

            {/* Desktop Table view (hidden on small screens) */}
            <div className="hidden sm:block overflow-x-hidden">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border bg-muted/20 text-muted-foreground font-mono text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-4 text-center w-16">Rank</th>
                    <th className="py-3 px-4">Player</th>
                    <th className="py-3 px-4 text-center w-28">Rating</th>
                    <th className="py-3 px-4 text-center w-20">Wins</th>
                    <th className="py-3 px-4 text-center w-20">Losses</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {profiles.map((p, idx) => {
                    const isMe = p.username === myUsername;
                    const rank = idx + 1;

                    return (
                      <tr
                        key={p.username}
                        className={`transition-colors ${
                          isMe
                            ? "bg-primary/10 hover:bg-primary/15 font-semibold"
                            : "hover:bg-muted/40"
                        }`}
                      >
                        {/* Rank with Trophy for top 3 */}
                        <td className="py-3 px-4 text-center font-mono">
                          <div className="flex items-center justify-center gap-1.5">
                            {rank === 1 && (
                              <Trophy
                                className="size-4 text-warning shrink-0"
                                aria-label="1st Place"
                              />
                            )}
                            {rank === 2 && (
                              <Trophy
                                className="size-4 text-muted-foreground shrink-0"
                                aria-label="2nd Place"
                              />
                            )}
                            {rank === 3 && (
                              <Trophy
                                className="size-4 text-primary shrink-0"
                                aria-label="3rd Place"
                              />
                            )}
                            <span
                              className={`font-bold ${
                                rank <= 3
                                  ? "text-foreground"
                                  : "text-muted-foreground"
                              }`}
                            >
                              #{rank}
                            </span>
                          </div>
                        </td>

                        {/* Player */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <div
                              className="size-7 rounded-full flex items-center justify-center font-mono font-bold text-[10px] shrink-0 border border-primary/40 text-primary-foreground select-none"
                              style={{
                                background:
                                  "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 65%, black))",
                              }}
                            >
                              {initials(p.username)}
                            </div>
                            <span className="font-medium text-foreground truncate max-w-[180px]">
                              {p.username}
                            </span>
                            {isMe && (
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25">
                                You
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Rating */}
                        <td className="py-3 px-4 text-center font-mono font-bold text-foreground">
                          {p.rating}
                        </td>

                        {/* Wins */}
                        <td className="py-3 px-4 text-center font-mono font-medium text-success">
                          {p.wins}
                        </td>

                        {/* Losses */}
                        <td className="py-3 px-4 text-center font-mono font-medium text-destructive">
                          {p.losses}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card list view (hidden on desktop, no sideways scrolling) */}
            <div className="sm:hidden flex flex-col divide-y divide-border">
              {profiles.map((p, idx) => {
                const isMe = p.username === myUsername;
                const rank = idx + 1;

                return (
                  <div
                    key={p.username}
                    className={`flex items-center justify-between p-3.5 gap-3 transition-colors ${
                      isMe ? "bg-primary/10" : "bg-card"
                    }`}
                  >
                    {/* Rank & User Info */}
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex items-center justify-center w-7 font-mono font-bold text-xs shrink-0">
                        {rank === 1 && (
                          <Trophy className="size-4 text-warning" aria-hidden="true" />
                        )}
                        {rank === 2 && (
                          <Trophy className="size-4 text-muted-foreground" aria-hidden="true" />
                        )}
                        {rank === 3 && (
                          <Trophy className="size-4 text-primary" aria-hidden="true" />
                        )}
                        {rank > 3 && (
                          <span className="text-muted-foreground">#{rank}</span>
                        )}
                      </div>

                      <div
                        className="size-8 rounded-full flex items-center justify-center font-mono font-bold text-xs shrink-0 border border-primary/40 text-primary-foreground select-none"
                        style={{
                          background:
                            "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 65%, black))",
                        }}
                      >
                        {initials(p.username)}
                      </div>

                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-xs text-foreground truncate">
                            {p.username}
                          </span>
                          {isMe && (
                            <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-primary/20 text-primary border border-primary/30">
                              You
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                          <span className="text-success font-medium">{p.wins}W</span>
                          <span>·</span>
                          <span className="text-destructive font-medium">{p.losses}L</span>
                        </div>
                      </div>
                    </div>

                    {/* Rating Badge */}
                    <div className="flex flex-col items-end shrink-0 font-mono">
                      <span className="text-xs font-bold text-foreground">
                        {p.rating}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        rating
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
