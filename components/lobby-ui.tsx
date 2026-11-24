"use client";

import { useEffect, useState, useCallback, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Hash,
  Plus,
  Users,
  UserRound,
  Terminal,
  Copy,
  Check,
  Wifi,
  WifiOff,
  Loader2,
  LogOut,
  TriangleAlert,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { socket } from "@/lib/socket";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { MatchScreen, type MatchData } from "@/components/match-screen";
import { ResultScreen, type MatchResultData } from "@/components/result-screen";
import { captureMatchDeadline } from "@/lib/match-clock";
import { clientErrorMessage, GENERIC_CLIENT_ERROR } from "@/server/src/client-errors";
import { initials, PlayerBadge } from "@/components/arena-ui";
import { pressStart2P } from "@/lib/fonts";
import "./lobby-ui.css";

// ── Types ──────────────────────────────────────────────────────────────────
type ConnStatus = "connecting" | "connected" | "offline";

interface Player {
  disconnected?: boolean;
  username: string;
  rating?: number;
  rematchReady?: boolean;
}

interface RoomState {
  visibility?: "public" | "private";
  roomCode: string;
  status: "waiting" | "ready" | "playing";
  hostUsername: string;
  players: Player[];
  rematchRequired?: boolean;
}

interface DiscoverableRoom {
  roomCode: string;
  hostUsername: string;
  problemTitle: string;
  mode: string;
  playerCount: number;
}

// ── Connection status pill ─────────────────────────────────────────────────
function StatusPill({ status }: { status: ConnStatus }) {
  if (status === "connected") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-success font-medium">
        <Wifi className="size-3.5" aria-hidden="true" />
        Connected
      </span>
    );
  }
  if (status === "connecting") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        Connecting…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-destructive font-medium">
      <WifiOff className="size-3.5" aria-hidden="true" />
      Offline
    </span>
  );
}

function LobbyHeader({ logoutLoading, onLogout }: {
  logoutLoading: boolean;
  onLogout: () => void;
}) {
  return (
    <header className="lobby-header">
      <div className="lobby-brand">
        <span className={pressStart2P.className}>DCST DUEL</span>
        <span className="lobby-format">1v1 Coding Arena</span>
      </div>
      <div className="lobby-header-actions">
        <Link href="/leaderboard" className="lobby-action lobby-outline">
          <Trophy className="lobby-leaderboard-trophy" aria-hidden="true" />
          Leaderboard
        </Link>
        <button type="button" className="lobby-action" onClick={onLogout} disabled={logoutLoading}>
          <LogOut aria-hidden="true" />
          <span>{logoutLoading ? "Logging out…" : "Log out"}</span>
        </button>
      </div>
    </header>
  );
}

function LobbyPlayer({
  username,
  rating,
  opponent = false,
  host,
  disconnected,
  children,
}: {
  username?: string;
  rating?: number;
  opponent?: boolean;
  host: boolean;
  disconnected?: boolean;
  children?: ReactNode;
}) {
  const empty = username === undefined;

  return (
    <div className="lobby-player" data-opponent={opponent} data-empty={empty}>
      <PlayerBadge name={username ?? ""} className="lobby-avatar" hexagonal />
      <span className="lobby-role">{opponent ? "Opponent" : "You"}</span>
      <div className="lobby-identity">
        <strong>{username ?? "Open slot"}</strong>
        {host && <span className="lobby-host">Host</span>}
      </div>
      <div className="lobby-record">
        {rating !== undefined && <span>{rating.toLocaleString("en-US")} DP</span>}
        {children}
      </div>
      <p className="lobby-readiness" data-disconnected={disconnected} aria-live="polite">
        {!empty && !disconnected && <Check aria-hidden="true" />}
        {empty ? "Waiting…" : disconnected ? "Reconnecting…" : "Ready"}
      </p>
    </div>
  );
}

// ── Waiting room view ──────────────────────────────────────────────────────
function WaitingRoom({
  roomState,
  username,
  wins,
  losses,
  rating,
  starting,
  connStatus,
  logoutLoading,
  onLeave,
  onStart,
  onLogout,
}: {
  roomState: RoomState;
  username: string;
  wins: number;
  losses: number;
  rating?: number;
  starting: boolean;
  connStatus: ConnStatus;
  logoutLoading: boolean;
  onLeave: () => void;
  onStart: () => void;
  onLogout: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copyCode = () => {
    navigator.clipboard.writeText(roomState.roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const isHost = username === roomState.hostUsername;
  const player = roomState.players.find((p) => p.username === username);
  const opponent = roomState.players.find((p) => p.username !== username);
  const full = roomState.players.length >= 2;
  const reconnecting = roomState.players.some((p) => p.disconnected);
  const connected = connStatus === "connected";

  const statusText = !connected
    ? "Reconnecting…"
    : !full
      ? "Waiting for an opponent…"
      : reconnecting
        ? "Waiting for a player to reconnect…"
        : isHost
          ? "Both players are here"
          : "Waiting for the host to start";

  return (
    <div className="lobby-room">
      <LobbyHeader logoutLoading={logoutLoading} onLogout={onLogout} />

      <main className="lobby-main">
        <h1 className={`${pressStart2P.className} lobby-title`}>Match Lobby</h1>
        <p className="lobby-room-summary">
          {roomState.visibility === "public" ? "Public room" : "Private room"}
          <span aria-hidden="true">·</span>
          {roomState.players.length} / 2 players
        </p>

        <div className="lobby-matchup">
          <LobbyPlayer username={username} rating={rating} host={isHost} disconnected={!connected || player?.disconnected}>
            <span className="lobby-stats">
              <span className="lobby-wins" aria-label={`${wins} wins`}>{wins}W</span>
              {" · "}
              <span className="lobby-losses" aria-label={`${losses} losses`}>{losses}L</span>
            </span>
          </LobbyPlayer>
          <span className="lobby-versus" aria-label="versus">VS</span>
          <LobbyPlayer
            username={opponent?.username}
            rating={opponent?.rating}
            opponent
            host={opponent !== undefined && opponent.username === roomState.hostUsername}
            disconnected={opponent?.disconnected}
          />
        </div>

        <div className="lobby-panel">
          <div className="lobby-code-row">
            <div>
              <span className="lobby-code-label">Room code</span>
              <span className="lobby-code">{roomState.roomCode}</span>
            </div>
            <button
              type="button"
              className="lobby-action lobby-outline lobby-copy"
              onClick={copyCode}
              aria-label="Copy room code"
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              <span role="status">{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>

          <div className="lobby-panel-footer">
            <p className="lobby-room-status" data-reconnecting={!connected || reconnecting} role="status">
              {statusText}
            </p>
            <div className="lobby-panel-actions">
              {isHost && (
                <button
                  type="button"
                  className="lobby-action lobby-start"
                  onClick={onStart}
                  disabled={!connected || !full || reconnecting || starting}
                >
                  {starting && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
                  {starting ? "Starting…" : "Start match"}
                </button>
              )}
              <button type="button" className="lobby-action lobby-outline lobby-leave" onClick={onLeave}>
                <LogOut aria-hidden="true" />
                Leave room
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

// ── LobbyUI — receives profile data from server page ───────────────────────
interface LobbyUIProps {
  username: string;
  wins: number;
  losses: number;
  rating?: number;
}

export function LobbyUI({ username, wins, losses, rating }: LobbyUIProps) {
  const router = useRouter();

  const [connStatus, setConnStatus] = useState<ConnStatus>("connecting");
  const [fatalMsg, setFatalMsg] = useState<string | null>(null);

  // null = lobby view; non-null = waiting room view
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  // Non-null while a match is in progress.
  const [matchData, setMatchData] = useState<MatchData | null>(null);
  const [opponentDisconnectDeadline, setOpponentDisconnectDeadline] = useState<number | null>(null);
  // Non-null when a match finishes; has priority over active match screen.
  const [matchResult, setMatchResult] = useState<MatchResultData | null>(null);
  // True from the moment the host clicks "Start match" until the server responds.
  const [starting, setStarting] = useState(false);
  // Holds the safety-timeout id so we can cancel it if the server responds first.
  const startingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [code, setCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [publicRooms, setPublicRooms] = useState<DiscoverableRoom[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [pendingRoom, setPendingRoom] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingRoom) return;
    const timer = setTimeout(() => {
      setPendingRoom(null);
      setRoomError("Room request timed out. Reconnect or try again.");
    }, 15_000);
    return () => clearTimeout(timer);
  }, [pendingRoom]);

  // Tracks whether the logout button is loading.
  const [logoutLoading, setLogoutLoading] = useState(false);
  const logoutInProgress = useRef(false);
  const [isAuthenticated, setIsAuthenticated] = useState(true);
  // Ref so socket listeners can read latest roomState without stale closure.
  const roomStateRef = useRef<RoomState | null>(null);
  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);

  // ── Connect on mount, disconnect on unmount ──────────────────────────────
  useEffect(() => {
    let cancelled = false;

    async function connect() {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (cancelled) return;

      if (!session?.access_token) {
        router.push("/");
        return;
      }

      // socket.auth resolves the latest session again for each handshake.
      socket.connect();
    }

    connect();

    return () => {
      cancelled = true;
      socket.disconnect();
    };
  }, [router]);

  // ── Socket event listeners ───────────────────────────────────────────────
  useEffect(() => {
    let duplicateRetries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const clearRetry = () => {
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
    };

    function onConnect() {
      setConnStatus("connected");
      setFatalMsg(null);
      duplicateRetries = 0;
      clearRetry();
      setRoomsLoading(true);
      setDiscoveryError(null);
      socket.emit("rooms:get");
    }

    function onDisconnect() {
      setConnStatus("offline");
      setPendingRoom(null);
      setRoomsLoading(true);
    }

    function onConnectError(err: Error) {
      const msg = err.message;

      if ((err as Error & { data?: { retryable?: boolean } }).data?.retryable) {
        setConnStatus("connecting");
        if (retryTimer === null) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (socket.disconnected) socket.connect();
          }, 3000);
        }
        return;
      }

      if (msg === "Unauthorized") {
        clearRetry();
        socket.disconnect();
        router.push("/");
        return;
      }

      if (msg === "Already connected in another tab") {
        if (retryTimer !== null) return;
        if (duplicateRetries < 15) {
          duplicateRetries++;
          setConnStatus("connecting");
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (socket.disconnected) socket.connect();
          }, 3000);
        } else {
          setFatalMsg("You are already connected in another tab.");
          setConnStatus("offline");
          socket.disconnect();
        }
        return;
      }

      setConnStatus("offline");
    }

    function onRoomCreated({ roomCode }: { roomCode: string }) {
      setPendingRoom(null);
      setRoomState({ roomCode, status: "waiting", hostUsername: "", players: [] });
      setRoomError(null);
      setMatchData(null);
      setStarting(false);
    }

    function onRoomJoined({ roomCode }: { roomCode: string }) {
      setPendingRoom(null);
      setRoomState({ roomCode, status: "waiting", hostUsername: "", players: [] });
      setRoomError(null);
      setMatchData(null);
      setStarting(false);
    }

    function onRoomState(state: RoomState) {
      const prev = roomStateRef.current;

      // A new opponent creates a fresh room flow rather than a rematch.
      if (state.status === "ready" && !state.rematchRequired) setMatchResult(null);

      if (state.status !== "playing") {
        setOpponentDisconnectDeadline(null);
        setMatchData(null);
        setStarting(false);
      }

      // "Opponent left" toast when guest leaves.
      if (prev && prev.players.length === 2 && state.players.length < 2) {
        const newUsernames = new Set(state.players.map((p) => p.username));
        const leaver = prev.players.find((p) => !newUsernames.has(p.username));
        if (leaver) {
          toast("Opponent left", {
            description: `${leaver.username} left the room`,
            duration: 6000,
            closeButton: true,
            icon: <TriangleAlert className="size-4 text-warning" aria-hidden="true" />,
            classNames: {
              toast: "!bg-card !border !border-warning/40 !text-foreground",
              title: "!text-foreground !font-semibold",
              description: "!text-muted-foreground",
              closeButton:
                "!bg-card !border-border !text-muted-foreground hover:!text-foreground",
            },
          });
        }
      }

      setRoomState(state);
      roomStateRef.current = state;
    }

    function onRoomError(message: unknown) {
      setPendingRoom(null);
      if (roomStateRef.current !== null) {
        toast.error(clientErrorMessage(message));
      } else {
        setRoomError(clientErrorMessage(message));
      }
      setStarting(false);
    }

    function onRoomClosed({
      reason,
      hostUsername,
    }: {
      reason: string;
      hostUsername?: string;
    }) {
      const hostName =
        (hostUsername && hostUsername.trim()) ||
        roomStateRef.current?.hostUsername ||
        "The host";
      setRoomState(null);
      roomStateRef.current = null;
      setOpponentDisconnectDeadline(null);
      setMatchData(null);
      setStarting(false);
      setPendingRoom(null);
      toast(reason === "Room expired" ? "Room expired" : "Host left", {
        description: reason === "Room expired" ? "This room is no longer available. Create or join another room." : `${hostName} left the room`,
        duration: 6000,
        closeButton: true,
        icon: <TriangleAlert className="size-4 text-warning" aria-hidden="true" />,
        classNames: {
          toast: "!bg-card !border !border-warning/40 !text-foreground",
          title: "!text-foreground !font-semibold",
          description: "!text-muted-foreground",
          closeButton:
            "!bg-card !border-border !text-muted-foreground hover:!text-foreground",
        },
      });
    }

    function onMatchStarting(data: Omit<MatchData, "clientDeadline">) {
      setMatchData({ ...data, clientDeadline: captureMatchDeadline(data.endsAt, data.serverNow) });
      setOpponentDisconnectDeadline(null);
      setMatchResult(null);
      setStarting(false);
    }

    function onMatchFinished(data: MatchResultData) {
      setOpponentDisconnectDeadline(null);
      setMatchResult(data);
      router.refresh();
    }

    function onOpponentDisconnected({ seconds }: { seconds: number }) {
      setOpponentDisconnectDeadline(performance.now() + Math.max(0, seconds) * 1000);
    }

    function onOpponentReconnected() {
      setOpponentDisconnectDeadline(null);
      toast.success("Opponent reconnected.", { duration: 3000 });
    }

    function onRoomsList(list: DiscoverableRoom[]) {
      setPublicRooms(list);
      setRoomsLoading(false);
      setDiscoveryError(null);
    }
    function onRoomsError(message: unknown) {
      setRoomsLoading(false);
      setDiscoveryError(clientErrorMessage(message));
    }
    function onRoomReset() {
      if (roomStateRef.current) toast.error("Your previous room is no longer available.");
      roomStateRef.current = null;
      setRoomState(null);
      setMatchData(null);
      setMatchResult(null);
      setStarting(false);
      setPendingRoom(null);
    }

    socket.on("connect", onConnect);
    socket.on("rooms:list", onRoomsList);
    socket.on("rooms:error", onRoomsError);
    socket.on("room-reset", onRoomReset);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("room-created", onRoomCreated);
    socket.on("room-joined", onRoomJoined);
    socket.on("room-state", onRoomState);
    socket.on("room-error", onRoomError);
    socket.on("room-closed", onRoomClosed);
    socket.on("match-starting", onMatchStarting);
    socket.on("match-finished", onMatchFinished);
    socket.on("opponent-disconnected", onOpponentDisconnected);
    socket.on("opponent-reconnected", onOpponentReconnected);

    return () => {
      clearRetry();
      socket.off("connect", onConnect);
      socket.off("rooms:list", onRoomsList);
      socket.off("rooms:error", onRoomsError);
      socket.off("room-reset", onRoomReset);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("room-created", onRoomCreated);
      socket.off("room-joined", onRoomJoined);
      socket.off("room-state", onRoomState);
      socket.off("room-error", onRoomError);
      socket.off("room-closed", onRoomClosed);
      socket.off("match-starting", onMatchStarting);
      socket.off("match-finished", onMatchFinished);
      socket.off("opponent-disconnected", onOpponentDisconnected);
      socket.off("opponent-reconnected", onOpponentReconnected);
    };
  }, [router]);

  // ── Keep the preserved lobby in sync with the browser session ────────────
  useEffect(() => {
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setIsAuthenticated(Boolean(session));
      if (event === "SIGNED_OUT") {
        socket.disconnect();
        router.replace("/");
        router.refresh();
      }
    });
    return () => subscription.unsubscribe();
  }, [router]);

  // ── Logout handler ───────────────────────────────────────────────────────
  const handleLogout = async () => {
    if (logoutInProgress.current) return;
    logoutInProgress.current = true;
    setLogoutLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      // SIGNED_OUT handles navigation, including sign-outs from another tab.
    } catch {
      toast.error(GENERIC_CLIENT_ERROR);
    } finally {
      // Cache Components preserves this state when navigating away.
      logoutInProgress.current = false;
      setLogoutLoading(false);
    }
  };

  // ── Room actions ─────────────────────────────────────────────────────────
  const handleCreate = useCallback(() => {
    setRoomError(null);
    setPendingRoom("create");
    socket.emit("create-room", { visibility });
  }, [visibility]);

  const handleJoin = useCallback(
    (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (code.trim() === "") {
        setJoinError("Enter a room code.");
        return;
      }
      if (code.length !== 6) {
        setJoinError("Room codes have 6 characters.");
        return;
      }
      setJoinError(null);
      setRoomError(null);
      setPendingRoom(code);
      socket.emit("join-room", { roomCode: code });
    },
    [code]
  );

  const handleLeave = useCallback(() => {
    socket.emit("leave-room");
    setOpponentDisconnectDeadline(null);
    setRoomState(null);
    setMatchData(null);
    setStarting(false);
  }, []);

  const handleStart = useCallback(() => {
    setStarting(true);
    socket.emit("start-match");
    if (startingTimeoutRef.current) clearTimeout(startingTimeoutRef.current);
    startingTimeoutRef.current = setTimeout(() => setStarting(false), 15_000);
  }, []);

  const inRoom = roomState !== null;

  // Derive opponent username for active match screen.
  const opponent = roomState?.players.find((p) => p.username !== username);
  const opponentUsername = opponent?.username ?? "Opponent";
  const myRoomPlayer = roomState?.players.find((p) => p.username === username);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (!isAuthenticated) return <Toaster position="top-center" />;

  return (
    <div className="flex flex-col min-h-[100dvh] bg-background">
      <Toaster position="top-center" />
      {fatalMsg && (
        <div role="alert" className="flex items-center gap-2.5 border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs sm:text-sm text-destructive">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{fatalMsg}</span>
        </div>
      )}

      {/* Match result view (has priority over active match screen) */}
      {matchResult ? (
        <ResultScreen
          result={matchResult}
          myUsername={username}
          statusPill={<StatusPill status={connStatus} />}
          canRematch={connStatus === "connected" && Boolean(roomState?.rematchRequired) && roomState?.players.length === 2}
          rematchReady={Boolean(myRoomPlayer?.rematchReady)}
          opponentReady={Boolean(opponent?.rematchReady)}
          onRematch={() => socket.emit("request-rematch")}
          onBackToLobby={() => {
            if (roomState !== null) {
              socket.emit("leave-room");
              setRoomState(null);
            }
            setMatchData(null);
            setMatchResult(null);
          }}
        />
      ) : matchData ? (
        <MatchScreen
          key={`${matchData.roomCode}:${matchData.roundNumber}`}
          matchData={matchData}
          onLeave={handleLeave}
          myUsername={username}
          myWins={wins}
          myLosses={losses}
          myRating={myRoomPlayer?.rating ?? rating}
          opponentUsername={opponentUsername}
          opponentRating={opponent?.rating}
          opponentDisconnectDeadline={opponentDisconnectDeadline}
          statusPill={<StatusPill status={connStatus} />}
        />
      ) : inRoom ? (
        /* Waiting room view */
        <WaitingRoom
          roomState={roomState}
          username={username}
          wins={wins}
          losses={losses}
          rating={myRoomPlayer?.rating ?? rating}
          starting={starting}
          connStatus={connStatus}
          logoutLoading={logoutLoading}
          onLeave={handleLeave}
          onStart={handleStart}
          onLogout={handleLogout}
        />
      ) : (
        <div className="home-lobby">
          <LobbyHeader logoutLoading={logoutLoading} onLogout={handleLogout} />
          <main className="home-main">
            <h1 className={`${pressStart2P.className} home-heading`}>
              <span>Ready for your next duel?</span>
            </h1>

            <div className="home-layout">
              <div className="home-rooms">
                <div className="home-actions">
                  <section className="home-card home-action-card" aria-labelledby="create-title">
                    <div className="home-intro">
                      <Plus aria-hidden="true" />
                      <div>
                        <h2 id="create-title">Create a room</h2>
                        <p>Invite a friend or find a challenger in public rooms.</p>
                      </div>
                    </div>
                    <fieldset aria-describedby="visibility-hint">
                      <legend>Room visibility</legend>
                      <div className="home-options">
                        {(["private", "public"] as const).map((option) => (
                          <label key={option}>
                            <input type="radio" name="visibility" value={option} checked={visibility === option}
                              onChange={() => setVisibility(option)} disabled={pendingRoom !== null} />
                            {option === "public" ? "Public" : "Private"}
                          </label>
                        ))}
                      </div>
                      <p id="visibility-hint" className="home-hint">
                        {visibility === "public" ? "Visible to all signed-in players. The host starts the match." : "Only players with your room code can join."}
                      </p>
                    </fieldset>
                    <Button onClick={handleCreate} className="home-primary" disabled={connStatus !== "connected" || pendingRoom !== null}>
                      {pendingRoom === "create" ? "Creating…" : "Create room"}
                    </Button>
                  </section>

                  <form className="home-card home-action-card" onSubmit={handleJoin} noValidate aria-labelledby="join-title">
                    <div className="home-intro">
                      <Users aria-hidden="true" />
                      <div>
                        <h2 id="join-title">Join a room</h2>
                        <p>Enter a room code to face an opponent.</p>
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="room-code">Room code</Label>
                      <div className="home-code-input">
                        <Hash aria-hidden="true" />
                        <Input id="room-code" type="text" placeholder="ABC123" value={code}
                          onChange={(e) => {
                            setCode(e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6));
                            setJoinError(null);
                            setRoomError(null);
                          }}
                          maxLength={6} autoComplete="off" autoCapitalize="characters" spellCheck={false}
                          aria-invalid={Boolean(joinError)} aria-describedby="join-feedback" />
                      </div>
                      <p id="join-feedback" role="alert" className="home-error">{joinError ?? roomError}</p>
                    </div>
                    <Button type="submit" className="home-primary" disabled={connStatus !== "connected" || pendingRoom !== null}>
                      {pendingRoom === code && pendingRoom !== null ? "Joining…" : "Join room"}
                    </Button>
                  </form>
                </div>

                <section aria-labelledby="public-rooms-title" className="home-card home-public">
                  <div className="home-public-header">
                    <h2 id="public-rooms-title">Public rooms</h2>
                    <span>Live · 1v1</span>
                  </div>
                  <div className="home-list" aria-live="polite" aria-busy={connStatus === "connected" && roomsLoading}>
                    {connStatus !== "connected" ? (
                      <p role="status" className="home-list-state">{connStatus === "connecting" ? "Connecting to public rooms…" : "Offline. Rooms will update when you reconnect."}</p>
                    ) : discoveryError ? (
                      <p role="alert" className="home-list-state home-error">{discoveryError}</p>
                    ) : roomsLoading ? (
                      <p role="status" className="home-list-state"><Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />Loading public rooms…</p>
                    ) : publicRooms.length === 0 ? (
                      <p role="status" className="home-list-state">No public rooms yet. Create one to invite a challenger.</p>
                    ) : (
                      <div className="home-room-strip" role="group" aria-label="Available public rooms" tabIndex={0}>
                        {publicRooms.map((room) => (
                          <div key={room.roomCode} className="home-room-row">
                            <div>
                              <strong>{room.roomCode}</strong>
                              <p title={room.hostUsername}>{room.hostUsername}</p>
                              <small>{room.mode} · {room.playerCount}/2 players</small>
                            </div>
                            <Button aria-label={`Join room ${room.roomCode}`} disabled={pendingRoom !== null} onClick={() => {
                              setRoomError(null);
                              setPendingRoom(room.roomCode);
                              socket.emit("join-public-room", { roomCode: room.roomCode });
                            }} className="home-primary">
                              {pendingRoom === room.roomCode ? <><Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />Joining…</> : "Join"}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {roomError && <p role="alert" className="home-error">{roomError}</p>}
                  </div>
                </section>
              </div>

              <aside className="home-sidebar">
                <section className="home-card home-profile" aria-labelledby="profile-title">
                  <h2 id="profile-title"><UserRound aria-hidden="true" />Player profile</h2>
                  <div className="home-player">
                    <span className="home-initials" aria-hidden="true">{initials(username)}</span>
                    <div><strong>{username}</strong><p>Duel Challenger</p></div>
                  </div>
                  <dl className="home-stats">
                    <div><dt>Rating</dt><dd className={pressStart2P.className}>{rating ?? 1000}</dd></div>
                    <div><dt>Wins</dt><dd className={pressStart2P.className}>{wins}</dd></div>
                    <div><dt>Losses</dt><dd className={pressStart2P.className}>{losses}</dd></div>
                  </dl>
                </section>

                <section className="home-card home-guide" aria-labelledby="guide-title">
                  <h2 id="guide-title"><Terminal aria-hidden="true" />How to play</h2>
                  <ol>
                    <li><strong>Create or join a room.</strong><p>Start a new match room or join with a 6-character code.</p></li>
                    <li><strong>Face your opponent.</strong><p>Enter the arena and solve the same problem.</p></li>
                    <li><strong>First correct submission wins.</strong><p>Be the first to submit a correct solution to claim victory.</p></li>
                  </ol>
                  <p className="home-fair-play">Play fair. Cheating cannot be completely prevented, so play at your own discretion.</p>
                </section>
              </aside>
            </div>
          </main>
        </div>
      )}
    </div>
  );
}
