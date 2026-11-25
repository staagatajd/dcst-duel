<!-- LOGO: add here -->

# DCST Duel

DCST Duel is a real-time 1v1 coding game for students at Visayas State University.

[Play DCST Duel](https://dcst-duel.vercel.app)

## What it is and how a match works

1. Sign in and create a room. Rooms are private by default. A friend can join with a six-character code. You can also join open public rooms from the lobby list.
2. The host starts the match when both players are connected. The server picks one problem for both players and starts a 15-minute timer.
3. Write and submit code in C, C++, Java, or Python. The first accepted submission wins. If time runs out, the server compares how many tests each player's best submission passed. Equal scores are a draw.
4. The result screen shows the outcome and any rating change. Both players must agree to a rematch.

Rated wins use an Elo-style rating update. Draws leave ratings unchanged.
The leaderboard shows the top 50 eligible players by rating. To qualify, play three rated matches against at least two different opponents. Up to two matches per opponent count toward qualification.

## Tech stack

| Technology | Role |
| --- | --- |
| Next.js | Serves the sign-in, lobby, arena, and leaderboard screens. |
| shadcn/ui | Provides shared UI components such as buttons and inputs. |
| Supabase | Handles Auth and stores game data in Postgres. Row Level Security controls which rows players can read. |
| Socket.IO and Express | Run the real-time game server and its HTTP health endpoints. |
| Judge0 | Compiles and runs player submissions. |
| Vercel | Hosts the Next.js website. |
| Azure VM | Hosts the Judge0 instance described in the server code. |

## Architecture

```mermaid
flowchart LR
    B[Player browser]
    W[Next.js website on Vercel]
    G[Socket.IO and Express server]
    S[Supabase Auth and Postgres]
    J[Judge0]

    B -->|Load pages| W
    B -->|Sign up and sign in| S
    W -->|Check sessions and fetch profiles and rankings| S
    B <-->|Room events, code submissions and results| G
    G -->|Verify sessions and read or write game data| S
    G -->|Judge submitted code| J
```

- The browser loads the website from Vercel and signs in through Supabase Auth.
- Next.js uses the signed-in session to load profile and leaderboard data.
- The browser connects directly to the game server to join rooms and play matches.
- The game server sends code to Judge0, then records verdicts and match results in Supabase.

## Security and reliability

- The game server verifies the Supabase access token and loads the player's profile on every socket connection. It rechecks connected sessions, closes expired sessions, and allows one active game connection per account.
- Socket handshakes and WebSocket upgrades check the configured origins. The server limits connection attempts per IP and throttles room creation, failed joins, and submissions.
- The game server calls Judge0 and calculates scores. Browsers receive verdicts and scores. Match payloads include only sample tests, and database policies restrict players' test queries to those samples.
- Row Level Security limits match reads to participants and submission reads to their authors. Match and rating writes require the backend service role.
- A database trigger restricts new signups and email changes to VSU email addresses or addresses on a private allowlist.
- A player can get one unrated early cancellation per rolling 24 hours by leaving in the first minute. A forfeit counts as rated only if the winner has a recorded submission.
- The server retries failed result saves. The database locks the match while applying the result so a retry cannot award ratings twice.

## Run it locally

### Prerequisites

- Node.js 22 or newer and npm.
- A Supabase development project with email sign-in enabled.
- A running Judge0 instance reachable by the game server. The server requires its Judge0 connection settings at startup.
- An active problem bank for matches and two eligible accounts to try a duel.

### Install and start

1. Install both sets of dependencies from the project root.

   ```sh
   npm ci
   npm ci --prefix server
   ```

2. Apply the migrations to your development project. Select that project when the CLI prompts you to link it. [Supabase migration guide](https://supabase.com/docs/guides/deployment/database-migrations)

   ```sh
   npx supabase login
   npx supabase link
   npx supabase db push --remote
   ```

3. Create `.env.local` in the project root and `server/.env` for the game server. Use the variable names in the table below. Make sure the game server permits the frontend's origin.
4. If your database has an empty problem bank, seed it with problems you have permission to use. The project's problem bank is private. The seed script takes its source from `server/problems/`. Run it from `server/` after configuring the server and Judge0.

   ```sh
   npx tsx --env-file=.env scripts/seed-problems.ts
   ```

5. From the project root, start the game server and website in separate terminals.

   ```sh
   npm run dev --prefix server
   ```

   ```sh
   npm run dev
   ```

6. Open the URL printed by Next.js. To play both sides of a match, sign in with different accounts in two browser profiles.

### Environment variables

`NEXT_PUBLIC_` variables are public and can appear in the browser bundle. Keep the variables marked **Secret** on the game server.

| Name | Where | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Web, public | Supabase API URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Web, public | Supabase publishable key. Use this or the anon key. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Web, public | Older Supabase anon key supported as an alternative. |
| `NEXT_PUBLIC_SOCKET_URL` | Web, public | Game server URL. Optional with the default local setup. |
| `SUPABASE_URL` | Server only | API URL for the same Supabase project. |
| `SUPABASE_PUBLISHABLE_KEY` | Server only | Publishable key used by the server to verify player sessions. |
| `SUPABASE_SECRET_KEY` | Server only, **Secret** | Privileged Supabase key for backend database operations. |
| `JUDGE0_URL` | Server only | Judge0 API URL. |
| `JUDGE0_AUTH_HEADER` | Server only | Name of the header used to authenticate Judge0 requests. |
| `JUDGE0_AUTH_TOKEN` | Server only, **Secret** | Credential sent with Judge0 requests. |
| `JUDGE_MAX_CONCURRENT` | Server only | Optional cap on submissions being judged at once. |
| `CLIENT_ORIGINS` | Server only | Comma-separated list of allowed frontend origins. Required in production. |
| `PORT` | Server only | Optional game server listening port. |
| `TRUST_PROXY` | Server only | Optional setting to use client addresses forwarded by a trusted proxy. |
| `NODE_ENV` | Server only | Runtime mode. Production mode requires explicit allowed origins. |

## Project structure

```text
app/                  Next.js pages and layouts
components/           Game screens, editor, and shared UI
docs/                 Room design and match testing notes
lib/                  Supabase clients, socket client, and helpers
public/               Static website assets
server/               Game server package
├── scripts/          Problem seeding and judge checks
├── src/              Socket events, rooms, scoring, and Judge0 integration
└── test/             Game server tests
supabase/             Database and Auth configuration
├── migrations/       Schema, access policies, and database functions
├── templates/        Signup confirmation email template
└── tests/            Database checks
```

## Deployment overview

Vercel serves the website. The Socket.IO backend runs separately and connects to Supabase and Judge0. Apply Supabase migrations before updating the backend. Configure the website with the game server URL and allow the website's origin on the backend.

## Roadmap and known limits

- Gameplay has one mode, a 1v1 race.
- Room presence lives in memory on a single game server process. Running multiple instances would require shared presence and a Socket.IO adapter.
- A server restart can recover waiting rooms but cancels matches that were in progress without changing ratings.
- Rematches require at least two active problems so the server can pick a different one.

## Author

Jerome Daniel Sta. Agata, 3rd-year CS student at Visayas State University. [staagatajd on GitHub](https://github.com/staagatajd)
