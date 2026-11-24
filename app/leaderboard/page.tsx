import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { MatchHeader } from "@/components/arena-ui";
import { initials } from "@/lib/player";
import { pressStart2P } from "@/lib/fonts";
import "@/components/duel.css";
import "./leaderboard.css";

export const instant = false;

interface ProfileRecord {
  id: string;
  username: string;
  rating: number;
  wins: number;
  losses: number;
  rated_matches: number;
}

const number = new Intl.NumberFormat("en-US");

function PixelTrophy() {
  return <svg className="leaderboard-trophy" viewBox="0 0 112 76" fill="none" aria-hidden="true" shapeRendering="crispEdges">
    <path fill="#ffcb55" d="M31 4h50v6h12v18h-5v7h-8v7h-7v7h-6v13h8v7H37v-7h8V49h-6v-7h-7v-7h-8v-7h-5V10h12V4Zm-6 12v10h5v6h5V16H25Zm57 0v16h5v-6h1V16h-6Z" />
    <path fill="#ffe697" d="M36 10h5v21h5v8h-5v-5h-5V10Z" />
    <path fill="#ffcb55" d="M4 22h7v6H4zm7 6h6v6h-6zm-7 6h7v6H4zm97-12h7v6h-7zm-6 6h6v6h-6zm6 6h7v6h-7z" />
  </svg>;
}

function RankGraphic() {
  return <svg className="leaderboard-rank-art" viewBox="0 0 120 78" aria-hidden="true">
    <g fill="#ffca50">
      <path d="M35 72C16 65 10 45 17 19l3 1C14 42 19 61 37 69zM85 72c19-7 25-27 18-53l-3 1c6 22 1 41-17 49z" />
      <path d="M19 27C9 24 10 15 14 12c7 3 8 9 5 15zm1 12C9 39 7 31 9 27c8 0 12 5 11 12zm4 12C13 53 9 46 10 42c8-2 13 2 14 9zm7 10c-10 5-16 0-17-4 7-4 14-2 17 4zm8 8c-7 8-14 6-17 3 5-6 12-7 17-3zM21 22c0-10 5-15 12-15 0 8-5 13-12 15zm80 5c10-3 9-12 5-15-7 3-8 9-5 15zm-1 12c11 0 13-8 11-12-8 0-12 5-11 12zm-4 12c11 2 15-5 14-9-8-2-13 2-14 9zm-7 10c10 5 16 0 17-4-7-4-14-2-17 4zm-8 8c7 8 14 6 17 3-5-6-12-7-17-3zM99 22c0-10-5-15-12-15 0 8 5 13 12 15z" />
    </g>
    <text x="60" y="59" textAnchor="middle" fill="#ffca50" fontSize="57" fontWeight="700" fontFamily="monospace">1</text>
  </svg>;
}

function Avatar({ name }: { name: string }) {
  return <span className="leaderboard-avatar" aria-hidden="true">{initials(name)}</span>;
}

export default async function LeaderboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const [myResult, rankedResult] = await Promise.all([
    supabase.from("profiles").select("username, rating, rated_matches").eq("id", user.id).single(),
    supabase.from("profiles").select("id, username, rating, wins, losses, rated_matches")
      .gte("rated_matches", 3).order("rating", { ascending: false })
      .order("wins", { ascending: false }).order("id", { ascending: true }).limit(50),
  ]);
  const profiles: ProfileRecord[] = rankedResult.data ?? [];
  const me = myResult.data;
  const isListed = profiles.some((profile) => profile.id === user.id);
  const matchesNeeded = Math.max(0, 3 - (me?.rated_matches ?? 0));
  const leader = profiles[0];

  return <div className="duel leaderboard-page">
    <MatchHeader><Link href="/lobby" className="leaderboard-back"><ArrowLeft size={20} aria-hidden="true" /> Back to Lobby</Link></MatchHeader>
    <main className="leaderboard-content">
      <div className="leaderboard-heading">
        <div className="leaderboard-title"><PixelTrophy /><h1 className={pressStart2P.className}>LEADERBOARD</h1></div>
        <p>Top players · 3 rated matches to qualify</p>
      </div>

      {rankedResult.error ? <div className="leaderboard-state" role="alert"><h2>Leaderboard unavailable</h2><p>Could not load the rankings. Please try again.</p><Link href="/leaderboard">Try again</Link></div> : <>
        {leader ? <section className={`leaderboard-feature${leader.id === user.id ? " is-current" : ""}`} aria-label="First place">
          <RankGraphic />
          <div className="leaderboard-feature-player"><Avatar name={leader.username} /><strong>{leader.username}</strong>{leader.id === user.id && <span className="leaderboard-you">YOU</span>}</div>
          <div className="leaderboard-feature-stats">
            <strong className="leaderboard-feature-rating" aria-label={`Rating ${number.format(leader.rating)}`}>{number.format(leader.rating)}</strong>
            <div className="leaderboard-feature-record"><span>{number.format(leader.wins)} wins</span><span>{number.format(leader.losses)} losses</span></div>
          </div>
          <span className="leaderboard-top-label">TOP PLAYER</span>
        </section> : <div className="leaderboard-state"><h2>No ranked players yet</h2><p>Complete 3 rated matches to claim the first spot.</p></div>}

        {profiles.length > 1 && <table className="leaderboard-table">
          <thead><tr><th scope="col">#</th><th scope="col">PLAYER</th><th scope="col">RATING</th><th scope="col">WINS</th><th scope="col">LOSSES</th></tr></thead>
          <tbody>{profiles.slice(1).map((profile, index) => <tr key={profile.id} className={profile.id === user.id ? "is-current" : undefined}>
            <td data-label="Rank">{index + 2}</td><td data-label="Player"><div className="leaderboard-player"><Avatar name={profile.username} /><span>{profile.username}</span>{profile.id === user.id && <span className="leaderboard-you">YOU</span>}</div></td>
            <td data-label="Rating">{number.format(profile.rating)}</td><td data-label="Wins">{number.format(profile.wins)}</td><td data-label="Losses">{number.format(profile.losses)}</td>
          </tr>)}</tbody>
        </table>}
        {!isListed && me && <section className="leaderboard-personal"><div><strong>{me.username} <span className="leaderboard-you">YOU</span></strong><p>{matchesNeeded > 0 ? `Play ${matchesNeeded} more rated ${matchesNeeded === 1 ? "match" : "matches"} to enter the leaderboard` : "Play more rated matches to climb into the top 50"}</p></div><div className="leaderboard-personal-rating"><span>Your rating</span><strong>{number.format(me.rating)}</strong></div><Link href="/lobby">Duel Now</Link></section>}
      </>}
    </main>
  </div>;
}
