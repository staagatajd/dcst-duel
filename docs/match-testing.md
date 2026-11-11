# Manual match testing

Use two separate browser profiles with different signed-in accounts. Their stats
will change during rated tests. Start Judge0 and both app servers as usual.

## Apply the database fix first

From the repository root, review pending migrations before applying them:

```powershell
npx supabase db push --dry-run
npx supabase db push
```

The latest migration is `20261111100000_public_rooms.sql`; see [public-room testing and deployment](public-rooms.md). The earlier `20261111010000_draws_keep_rating.sql` makes draws preserve ratings. Keep the earlier floor fix too. Keep the original
winner/rating migration too; a fresh database needs both. Restart the Socket.IO
server after updating the code.

The limit in `server/src/match.ts` is 15 minutes. To test a forfeit, leave after
60 seconds and before the match timer expires. The disconnect grace period is
45 seconds for both waiting and playing rooms. The cancellation boundary stays
60 seconds.

## Test checklist

Record each account's rating, wins, losses, draws, and rated_matches before each
test so you can compare the changes afterward.

| Case | Action | Expected result |
| --- | --- | --- |
| Accepted win | One player submits a solution that passes every test; the other never submits. | Winner sees VICTORY, opponent sees DEFEAT. Scores show N/N and 0/N. Both rated_matches increase once; winner gains a win, loser gains a loss. At 1000 each, ratings become 1016 and 984. |
| Different partial scores | Both submit incomplete solutions with different passed test counts, then let time expire. | Higher best score wins. A later worse submission must not replace an earlier best. Match reason is time_up; stats and ratings update once. |
| Positive-score draw | Both reach the same positive partial score without being accepted, then let time expire. | DRAW, draws and rated_matches increase once for both. Both ratings stay unchanged, even when their starting ratings differ. No +/- badge is shown. |
| Empty draw | Neither submits, or both pass zero tests, then let time expire. | DRAW, scores show 0/N. Ratings and all profile counters stay unchanged. |
| Early leave | A player leaves before 60 seconds. Repeat with host and guest. | Remaining player sees MATCH CANCELLED. No profile counters or ratings change. Host leaving closes the room; guest leaving leaves the host waiting. |
| Forfeit | A player leaves after 60 seconds. Repeat with host and guest, and by closing a player's tab. | Remaining player wins by forfeit. Wins, losses, and rated_matches update once. Room cleanup follows the same host/guest rules. |
| Rematch agreement | Click Rematch on just one result screen, wait 10 seconds, then accept on the other. Repeat with each player requesting first. | Both stay on their result screens until both agree; readiness is visible to the opponent. Both then enter the arena with a different problem, fresh starter code, cleared submission history, and the same countdown duration. At least two problems must exist. Duplicate clicks cannot create another match. |
| Old submission during rematch | Include an old submission still being judged when the previous round ends, then agree to a rematch. | An old result must not finish or appear in the new match. Each finished match updates stats once. |
| Database outage | On localhost, briefly disable the server machine's internet before time-up, then restore it while leaving the server running. Repeat around a leave if practical. | A retry error appears; the match stays locked. After connectivity returns, it finishes automatically. The first outcome is preserved and stats update once. An early leave stays cancelled even if recovery occurs after 60 seconds. |
| Result navigation | Leave one result screen open while the other requests a rematch; also try Back to lobby. | Opponent cannot start alone. The result persists until both agree or the player leaves. Lobby stats refresh without a manual reload. Leaving disables the opponent's rematch; ratings appear for both players in the room, arena, and result screen. |
| Leaderboard/mobile | Complete three rated matches and open the leaderboard; inspect the result and leaderboard at a phone width. | Eligible player appears if in the top 50; own row is highlighted. Text is readable, buttons are usable, and content does not overflow horizontally. |

After each match, inspect its Supabase `matches` row: `status = finished`, the
correct `winner_id`/`is_draw`/`end_reason`, an `ended_at` value, and rating changes
that match each profile's actual before/after rating. New accounts' default
ratings are 1000; later wins do not necessarily give exactly 16 points.

Optional floor test on disposable accounts: set both ratings to 5 through your
trusted database admin, then finish a rated win. The winner should have 10 and
the loser 0, with +5 / -5 displayed. The sum stays 10 and no rating is negative.

## What the less obvious tests mean

- **Database outage:** the game server temporarily cannot reach Supabase while
  saving the final result. Keep the server running and restore connectivity;
  completion should retry rather than getting stuck or awarding ratings twice.
- **Forfeit:** leaving a match after 60 seconds awards the opponent a win. Leaving
  before that cancels it without changing stats. A 60-second match expires at
  the same boundary, so use a longer limit to test forfeits normally.
- **Old submission during rematch:** Judge0 may still be judging code from the
  last round. If that answer comes back late, it must not end the new round.
- **Draw ratings:** equal best partial scores are a draw. Neither player gains
  or loses rating, regardless of their starting ratings or submission order.
  Positive-score draws still increment draws and rated_matches. A fully accepted
  solution still wins immediately.

## Automated local checks

```powershell
# Repository root
npx tsc --noEmit --incremental false
npx eslint app/leaderboard/page.tsx components/result-screen.tsx

# server directory
npx tsc --noEmit
npm test
```

`npm test` uses simulated database/Judge0 responses and does not load `.env`.
For SQL checks, `node supabase/tests/run-local.cjs` from the root creates a
disposable local PostgreSQL database, applies all migrations, tests the function,
then stops and removes that database. It requires local PostgreSQL binaries
(override `POSTGRES_BIN` if needed) and free port 15439. It never connects to
hosted Supabase.
