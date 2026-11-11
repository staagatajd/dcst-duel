# Global public rooms

Public and private rooms use the existing 1v1 host-start, race-to-accept gameplay,
15-minute deadline, judge, ratings, results, and mutual-consent rematch flow.
Private remains the default, including for old clients emitting `create-room`
without a payload. Public rooms can also be joined by their six-character code.
There is no separate Timed game mode in this MVP.

## Database and lifecycle

Apply `supabase/migrations/20261111100000_public_rooms.sql` before deploying the
backend. No tables, enum values, or client write policies are added. The existing
`matches` record now exists at room creation and is activated when the host starts.

| Persistent state | Meaning |
| --- | --- |
| `waiting`, no player2 | One reserved slot; discoverable only if public, host available, lease valid |
| `waiting`, player2 set | Both slots reserved; existing client room state is `ready` |
| `in_progress` | Existing client room state is `playing`, including start setup |
| `finished` | Completed match; `end_reason = cancelled` identifies cancellation |

New fields are `visibility` (`private` by default), `expires_at`, and
`host_available`. A check prevents the same player occupying both slots. A partial
unique index enforces one active match per room code while preserving code reuse
across finished rounds. Existing historical rows stay private.

Backend-only SQL functions:

- `create_waiting_room(uuid,text,text)` creates a reservation and selects its problem.
- `reserve_room_slot(uuid,text,boolean)` atomically reserves player2. Its conditional
  UPDATE locks/rechecks the row under contention. A per-user transaction advisory
  lock prevents simultaneous create/join operations from putting one user in two rooms.
- `release_waiting_room(uuid,uuid)` cancels a waiting host's reservation or frees
  the waiting guest's slot; unrelated identities cannot release participants.
- `expire_waiting_rooms()` cancels expired waiting records.

Only `service_role` may execute these functions. Participant-only SELECT RLS and
the absence of client match write policies are unchanged. Socket identities come
from the existing Supabase JWT/profile middleware. Client-supplied identities,
statuses, and match IDs are never used to authorize room operations. Summaries
contain only room code, host username, problem title, mode, and player count;
socket IDs, auth IDs, ratings, private rooms, and hidden tests are excluded.

## Socket protocol

| Event | Direction | Payload/behavior |
| --- | --- | --- |
| `create-room` | Client → server | Optional `{ visibility: 'private' \| 'public' }` |
| `rooms:get` | Client → server | Subscribe and request an initial snapshot; repeated on reconnect |
| `rooms:list` | Server → subscribers | Full ordered array of `{ roomCode, hostUsername, problemTitle, mode: 'Race', playerCount: 1 }` |
| `rooms:error` | Server → subscribers | Temporary discovery failure; maintenance retries |
| `join-public-room` | Client → server | `{ roomCode }`; DB requires public visibility |
| `join-room` | Client → server | Existing code join; same atomic reservation handler |
| `room-reset` | Server → client | Reconnection found no recoverable membership |

Existing `room-created`, `room-joined`, `room-state`, `room-error`, `room-closed`,
`start-match`, `match-starting`, submission, finish, and rematch events remain.
`room-state` adds visibility and each player's disconnected flag. Match-specific
events still target the existing Socket.IO room or participant sockets only.

Full snapshots replace separate created/updated/closed discovery deltas. Reads
and sends are serialized to prevent stale snapshots overtaking newer ones.
Creation, joins, releases, disconnect availability changes, reconnects, and match
completion publish updates. A 10-second maintenance pass also publishes refreshed
snapshots, renews connected waiting hosts' 60-second leases, and expires/reconciles
abandoned records. Browsers do not poll or require a page refresh.

## Disconnects and restart

All rooms reserve membership for 45 seconds after disconnect. An offline waiting
host is hidden immediately; a disconnected guest keeps the reserved slot until
return or grace expiry. Starting requires both players connected. Explicit leave
remains immediate. Active gameplay keeps the existing forfeit/cancellation rules.

HTTP binds first and logs `Server listening on port 4000` (or the actual configured
port). `/` is a liveness endpoint; `/ready` returns 503 until initialization
completes, then 200. Socket connections receive a retryable error while recovering;
the lobby retries automatically. Before enabling matchmaking, the backend cancels orphaned in-progress matches
without ratings, expires stale waiting records, and restores up to the existing
500-room capacity from PostgreSQL. Restored hosts are unavailable until they
authenticate and reconnect. Restored players have a 45-second recovery window.
An expired lease cannot be renewed into availability. Failed offline-player
cleanup retries, and maintenance reconciles expired records with the local cache.

Initialization failures log the failing stage and Supabase message/code/details/hint,
then retry every 10 seconds while HTTP stays available. Database requests have a
10-second timeout. Cache membership and grace timers are committed only after all
recovery queries/updates succeed, so a partial failure cannot expose a partial
room store. Cleanup failures propagate to initialization rather than being swallowed.

If startup reports a missing `expire_waiting_rooms` function (`PGRST202`) or
missing `matches.visibility` column (`42703`), the public-room migration has not
been applied to the configured database. Apply the migration through the normal
Supabase deployment workflow. HTTP liveness alone does not mean matchmaking is ready.

## Files

Created: `server/src/discovery.ts`, `server/src/socket-handlers.ts`,
`server/src/startup.ts`, `server/src/errors.ts`, `server/test/startup.test.cjs`,
`server/test/fixtures/startup-db.cjs`,
`server/test/public-rooms.test.cjs`, `supabase/migrations/20261111100000_public_rooms.sql`,
`supabase/tests/public_rooms.sql`, `supabase/tests/room-concurrency.cjs`, and this guide.

Modified: `components/lobby-ui.tsx`, `server/src/rooms.ts`, `server/src/match.ts`,
`server/src/finish.ts`, `server/src/index.ts`, `server/src/cleanup.ts`, `server/src/db.ts`, both existing server test files,
`supabase/tests/run-local.cjs`, `docs/match-testing.md`, and `.gitignore` (server build output).
The existing `/lobby` page continues to render `LobbyUI`; no unrelated page redesign.

## Deployment

1. Review/apply the migration with the usual Supabase migration workflow.
2. Deploy/restart the single Socket.IO server and rebuild/deploy the frontend.
3. Set `NEXT_PUBLIC_SOCKET_URL` at frontend build time to the same publicly
   accessible HTTPS Socket.IO backend for every device. A localhost URL only
   works on the local machine.
4. Include the deployed frontend's origin in the backend's comma-separated
   `CLIENT_ORIGINS`. The host/proxy must support Socket.IO WebSocket upgrades and
   HTTP long polling. Retain the existing Supabase and Judge0 environment variables;
   no new variables are required. Keep the Supabase secret on the backend only.

This is a single-backend deployment. SQL reservations remain atomic independently
of memory, but multiple simultaneous backend instances would require shared
presence/ownership and a Socket.IO adapter before enabling horizontal scaling.
Deploy this version with the previous backend stopped; it changes match creation
from start time to room creation, so mixed old/new backend writes are unsupported.
New rooms require at least one seeded problem. In-progress gameplay is cancelled
on process restart; only waiting-room recovery is implemented.

## Verification

`npm test --prefix server` passed all 57 tests. It covers the existing lifecycle/reconnection cases,
browser visibility/loading/live snapshots/join failures, and real localhost
Socket.IO clients for discovery, shared match payloads, private code joining,
capacity, waiting reconnect, restart restoration, abandonment, completion, and
rematch. Startup tests also exercise the real `index.ts` entrypoint with a missing
migration, delayed initialization, diagnostic logging, retries/readiness, binding
errors, partial recovery, and cleanup failure propagation. Its Supabase/Judge0
responses and authentication boundary use test fixtures.

`node supabase/tests/run-local.cjs` creates/removes a disposable PostgreSQL cluster,
applies every migration, runs rating/room/RLS/permission checks, and launches
competing PostgreSQL sessions for the final slot and same-user cross-room joins.
It never connects to hosted Supabase. It requires PostgreSQL binaries (override
`POSTGRES_BIN`) and localhost port 15439. Restricted Windows sandboxes may require
running these tests outside the sandbox for PostgreSQL and loopback sockets.

Both TypeScript checks, lint on changed source, and `npm run build --prefix server`
passed. The frontend production build was attempted, including a retry with
network access and a cleared generated build cache; this environment crashes in
Turbopack's CSS worker startup for `app/globals.css` with "node process exited
before we could connect to it". A successful frontend production build and a
deployed cross-device smoke test remain unverified. Hosted migrations were not
applied and no hosted deployment or live Judge0 evaluation was performed.
