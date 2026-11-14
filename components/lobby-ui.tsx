"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Hash,
  Plus,
  Users,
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
import {
  ArenaHeader,
  ArenaPlayersBar,
  initials,
} from "@/components/arena-ui";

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

// ── Waiting room view ──────────────────────────────────────────────────────
function WaitingRoom({
  roomState,
  username,
  wins,
  losses,
  rating,
  matchStarting,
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
  matchStarting: boolean;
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

  // True when this player is the room host.
  const isHost = username === roomState.hostUsername;

  // Find opponent in the room, if any.
  const opponent = roomState.players.find((p) => p.username !== username);
  const opponentUsername = opponent ? opponent.username : null;

  const statusText =
    roomState.players.length >= 2
      ? "Both players are here"
      : "Waiting for an opponent…";

  return (
    <div className="flex flex-col min-h-[100dvh] bg-background">
      {/* ── Arena Header ────────────────────────────────────────────── */}
      <ArenaHeader
        centerContent={
          <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-full border border-border bg-muted/40 font-mono text-xs text-muted-foreground select-none">
            <span
              className="size-1.5 rounded-full bg-warning animate-pulse"
              aria-hidden="true"
            />
            <span>WAITING ROOM</span>
          </div>
        }
        rightContent={
          <>
            <StatusPill status={connStatus} />
            <Link
              href="/leaderboard"
              aria-label="Leaderboard"
              className="inline-flex items-center justify-center rounded-md border border-border bg-card hover:bg-muted text-xs font-semibold gap-1.5 min-h-[44px] sm:min-h-0 h-8 px-2.5 sm:px-3 text-foreground transition-colors cursor-pointer"
            >
              <Trophy className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="hidden sm:inline">Leaderboard</span>
            </Link>
            <span className="text-xs text-muted-foreground hidden sm:inline font-mono">
              {username}
            </span>
            <Button
              variant="outline"
              onClick={onLogout}
              disabled={logoutLoading}
              aria-label="Log out"
              className="cursor-pointer min-h-[44px] sm:min-h-0 text-xs font-semibold gap-1.5"
            >
              <LogOut className="size-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">
                {logoutLoading ? "Logging out…" : "Log out"}
              </span>
            </Button>
          </>
        }
      />

      {/* ── Players Bar (Purple Me on left, VS in center, Red Opponent on right) ── */}
      <ArenaPlayersBar
        myUsername={username}
        myWins={wins}
        myLosses={losses}
        myRating={rating}
        opponentUsername={opponentUsername}
        opponentRating={opponent?.rating}
      />

      {/* ── Main content area ───────────────────────────────────────── */}
      <main className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-lg flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
          {/* Card header bar */}
          <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
            <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
            <span className="font-mono text-xs font-semibold text-foreground">
              Room Lobby
            </span>
          </div>

          {/* Card body */}
          <div className="p-6 sm:p-7 flex flex-col gap-6">
            {/* Status section */}
            <div className="flex flex-col gap-1">
              <h2 className="font-semibold text-base sm:text-lg text-foreground">
                {roomState.visibility === "public" ? "Public room" : "Private room"}
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground">
                {matchStarting ? "Match starting…" : statusText}
              </p>
            </div>

            {/* Room code display with copy button */}
            <div className="flex flex-col gap-1.5 p-4 rounded-lg border border-border bg-muted/30">
              <span className="font-mono text-xs text-muted-foreground font-medium uppercase tracking-wider">
                Room code
              </span>
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-2xl sm:text-3xl font-bold tracking-widest text-foreground select-all">
                  {roomState.roomCode}
                </span>
                <Button
                  variant="outline"
                  onClick={copyCode}
                  aria-label="Copy room code"
                  className="cursor-pointer min-h-[44px] gap-1.5 px-3.5 font-mono text-xs"
                >
                  {copied ? (
                    <>
                      <Check className="size-4 text-success" aria-hidden="true" />
                      <span className="text-success font-medium">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Combatants roster */}
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-card/60 p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-muted-foreground font-medium">
                  Combatants ({roomState.players.length}/2)
                </span>
              </div>
              {roomState.players.map((p, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between text-xs sm:text-sm text-foreground py-1"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`size-2 rounded-full shrink-0 ${p.disconnected ? "bg-warning" : "bg-success"}`}
                      aria-hidden="true"
                    />
                    <span className="font-medium">{p.username}</span>
                    {p.username === roomState.hostUsername && (
                      <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                        Host
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground font-mono">
                    {p.disconnected ? "Reconnecting…" : "Ready"}
                  </span>
                </div>
              ))}
              {roomState.players.length < 2 && (
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-muted-foreground py-1">
                  <span
                    className="size-2 rounded-full border border-border animate-pulse shrink-0"
                    aria-hidden="true"
                  />
                  <span>Waiting for opponent…</span>
                </div>
              )}
            </div>

            {/* Host actions / guest status */}
            <div className="flex flex-col gap-3 pt-1">
              {!matchStarting && (
                isHost ? (
                  <Button
                    onClick={onStart}
                    disabled={connStatus !== "connected" || roomState.players.length < 2 || roomState.players.some((p) => p.disconnected) || starting}
                    className="w-full min-h-[44px] text-sm font-semibold cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs"
                  >
                    {starting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        Starting…
                      </>
                    ) : (
                      "Start match"
                    )}
                  </Button>
                ) : (
                  <div className="py-2.5 px-3 rounded-lg border border-border bg-muted/40 text-center">
                    <p className="text-xs sm:text-sm text-muted-foreground font-medium flex items-center justify-center gap-2">
                      <Loader2
                        className="size-3.5 animate-spin text-primary"
                        aria-hidden="true"
                      />
                      Waiting for the host to start
                    </p>
                  </div>
                )
              )}

              <Button
                variant="destructive"
                onClick={onLeave}
                className="w-full min-h-[44px] text-sm font-semibold cursor-pointer"
              >
                Leave room
              </Button>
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
          matchStarting={false}
          starting={starting}
          connStatus={connStatus}
          logoutLoading={logoutLoading}
          onLeave={handleLeave}
          onStart={handleStart}
          onLogout={handleLogout}
        />
      ) : (
        /* Main lobby view (3 columns desktop, 1 column mobile) */
        <>
          {/* ── Arena Header ────────────────────────────────────────── */}
          <ArenaHeader
            rightContent={
              <>
                <StatusPill status={connStatus} />
                <Link
                  href="/leaderboard"
                  aria-label="Leaderboard"
                  className="inline-flex items-center justify-center rounded-md border border-border bg-card hover:bg-muted text-xs font-semibold gap-1.5 min-h-[44px] sm:min-h-0 h-8 px-2.5 sm:px-3 text-foreground transition-colors cursor-pointer"
                >
                  <Trophy className="size-4 shrink-0 text-warning" aria-hidden="true" />
                  <span className="hidden sm:inline">Leaderboard</span>
                </Link>
                <span className="text-xs text-muted-foreground hidden sm:inline font-mono">
                  {username}
                </span>
                <Button
                  variant="outline"
                  onClick={handleLogout}
                  disabled={logoutLoading}
                  aria-label="Log out"
                  className="cursor-pointer min-h-[44px] sm:min-h-0 text-xs font-semibold gap-1.5"
                >
                  <LogOut className="size-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {logoutLoading ? "Logging out…" : "Log out"}
                  </span>
                </Button>
              </>
            }
          />

          {/* ── Main content area ───────────────────────────────────── */}
          <main className="flex-1 min-h-0 flex flex-col p-4 sm:p-6 lg:p-8 w-full max-w-7xl mx-auto">
            {/* 3-Column layout filling desktop width, stacked on mobile */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 flex-1 items-start">
              {/* ── Left Column: Player card with avatar, name, and records ── */}
              <div className="lg:col-span-3 xl:col-span-3 flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
                  <span
                    className="size-2 rounded-full bg-primary"
                    aria-hidden="true"
                  />
                  <span className="font-mono text-xs font-semibold text-foreground">
                    Player Profile
                  </span>
                </div>

                <div className="p-5 sm:p-6 flex flex-col items-center text-center">
                  <div
                    className="size-16 sm:size-20 rounded-full flex items-center justify-center
                               font-mono font-bold text-xl sm:text-2xl shrink-0 border border-primary/60
                               text-primary-foreground select-none shadow-xs"
                    style={{
                      background:
                        "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 65%, black))",
                    }}
                    aria-hidden="true"
                  >
                    {initials(username)}
                  </div>

                  <h2 className="font-bold text-base sm:text-lg text-foreground truncate mt-3 w-full">
                    {username}
                  </h2>
                  <span className="text-xs text-muted-foreground mt-0.5">
                    Duel Challenger
                  </span>

                  {/* Rating, Wins and Losses stats */}
                  <div className="grid grid-cols-3 gap-2 sm:gap-3 w-full mt-5">
                    <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-card/60 p-2.5 sm:p-3 shadow-xs">
                      <span className="font-mono text-xs text-muted-foreground font-medium">
                        Rating
                      </span>
                      <span className="font-mono font-bold text-lg sm:text-xl text-foreground leading-none">
                        {rating ?? 1000}
                      </span>
                    </div>
                    <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-card/60 p-2.5 sm:p-3 shadow-xs">
                      <span className="font-mono text-xs text-muted-foreground font-medium">
                        Wins
                      </span>
                      <span className="font-mono font-bold text-lg sm:text-xl text-success leading-none">
                        {wins}
                      </span>
                    </div>
                    <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-card/60 p-2.5 sm:p-3 shadow-xs">
                      <span className="font-mono text-xs text-muted-foreground font-medium">
                        Losses
                      </span>
                      <span className="font-mono font-bold text-lg sm:text-xl text-destructive leading-none">
                        {losses}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Center Column: Create Room and Join Room cards ── */}
              <div className="lg:col-span-6 xl:col-span-6 flex flex-col gap-5 sm:gap-6">
                <section aria-labelledby="public-rooms-title" className="rounded-xl border border-border bg-[#12151D] shadow-xs overflow-hidden">
                  <div className="flex items-center justify-between gap-3 px-4 py-3 bg-muted/50 border-b border-border">
                    <h2 id="public-rooms-title" className="font-mono text-xs font-semibold">Public Rooms</h2>
                    <span className="text-xs text-muted-foreground">Live · 1v1</span>
                  </div>
                  <div className="p-5 sm:p-6 flex flex-col gap-3" aria-live="polite" aria-busy={roomsLoading}>
                    <p className="text-xs text-muted-foreground">Find a challenger. Race to solve the problem before the 15-minute limit.</p>
                    {connStatus !== "connected" ? (
                      <p role="status" className="text-sm text-muted-foreground">{connStatus === "connecting" ? "Connecting to public rooms…" : "Offline. Rooms will update when you reconnect."}</p>
                    ) : discoveryError ? (
                      <p role="alert" className="text-sm text-destructive">{discoveryError}</p>
                    ) : roomsLoading ? (
                      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Loading public rooms…</p>
                    ) : publicRooms.length === 0 ? (
                      <p role="status" className="rounded-lg border border-dashed border-border p-5 text-sm text-muted-foreground text-center">No public rooms yet. Create one to invite a challenger.</p>
                    ) : publicRooms.map((room) => (
                      <div key={room.roomCode} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-[#0B0E14] p-3.5">
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="font-mono text-sm font-semibold text-[#22D3EE]">{room.roomCode}</p>
                          <p className="text-sm font-medium break-words">{room.hostUsername}</p>
                          <p className="text-xs text-muted-foreground mt-1">{room.mode} · {room.playerCount}/2 players</p>
                        </div>
                        <Button aria-label={`Join room ${room.roomCode}`} disabled={pendingRoom !== null} onClick={() => {
                          setRoomError(null);
                          setPendingRoom(room.roomCode);
                          socket.emit("join-public-room", { roomCode: room.roomCode });
                        }} className="min-h-[44px] cursor-pointer bg-[#6366F1] text-white hover:bg-[#6366F1]/90">
                          {pendingRoom === room.roomCode ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />Joining…</> : "Join"}
                        </Button>
                      </div>
                    ))}
                    {roomError && <p role="alert" className="text-xs text-destructive">{roomError}</p>}
                  </div>
                </section>
                {/* Create a room card */}
                <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
                    <span
                      className="size-2 rounded-full bg-primary"
                      aria-hidden="true"
                    />
                    <span className="font-mono text-xs font-semibold text-foreground">
                      Create Room
                    </span>
                  </div>

                  <div className="p-5 sm:p-6 flex flex-col gap-4">
                    <div className="flex items-start gap-3.5">
                      <div className="p-2.5 rounded-lg bg-primary/10 border border-primary/25 text-primary shrink-0">
                        <Plus className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-1 min-w-0">
                        <h2 className="font-semibold text-base sm:text-lg text-foreground">
                          Create a room
                        </h2>
                        <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                          Invite a friend or find a challenger in public rooms.
                        </p>
                      </div>
                    </div>

                    <fieldset className="flex flex-col gap-2">
                      <legend className="text-xs font-medium text-muted-foreground mb-2">Room visibility</legend>
                      <div className="grid grid-cols-2 gap-2">
                        {(["private", "public"] as const).map((option) => (
                          <label key={option} className={`flex items-center gap-2 rounded-lg border p-3 text-sm cursor-pointer ${visibility === option ? "border-primary bg-primary/10" : "border-border"}`}>
                            <input type="radio" name="visibility" value={option} checked={visibility === option} onChange={() => setVisibility(option)} disabled={pendingRoom !== null} className="accent-indigo-500" />
                            {option === "public" ? "Public" : "Private"}
                          </label>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">{visibility === "public" ? "Visible to all signed-in players. The host starts the match." : "Only players with your room code can join."}</p>
                    </fieldset>
                    <div className="pt-2">
                      <Button
                        onClick={handleCreate}
                        disabled={connStatus !== "connected" || pendingRoom !== null}
                        className="w-full min-h-[44px] text-sm font-semibold cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs"
                      >
                        {pendingRoom === "create" ? "Creating…" : "Create room"}
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Join a room card */}
                <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
                    <span
                      className="size-2 rounded-full bg-primary"
                      aria-hidden="true"
                    />
                    <span className="font-mono text-xs font-semibold text-foreground">
                      Join Room
                    </span>
                  </div>

                  <div className="p-5 sm:p-6 flex flex-col gap-4">
                    <div className="flex items-start gap-3.5">
                      <div className="p-2.5 rounded-lg bg-primary/10 border border-primary/25 text-primary shrink-0">
                        <Users className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-1 min-w-0">
                        <h2 className="font-semibold text-base sm:text-lg text-foreground">
                          Join a room
                        </h2>
                        <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                          Enter a room code to face an opponent.
                        </p>
                      </div>
                    </div>

                    <form
                      onSubmit={handleJoin}
                      noValidate
                      className="flex flex-col gap-3 pt-1"
                    >
                      <div className="flex flex-col gap-1.5">
                        <Label
                          htmlFor="room-code"
                          className="text-xs sm:text-sm font-medium text-muted-foreground"
                        >
                          Room code
                        </Label>

                        {/* Input with Hash icon and divider */}
                        <div className="relative">
                          <span className="pointer-events-none absolute left-0 inset-y-0 flex items-center pl-3">
                            <Hash
                              className="size-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span
                              aria-hidden="true"
                              className="ml-2.5 inline-block h-4 w-px bg-border opacity-60"
                            />
                          </span>
                          <Input
                            id="room-code"
                            type="text"
                            placeholder="ABC123"
                            value={code}
                            onChange={(e) => {
                              const v = e.target.value
                                .replace(/[^a-zA-Z0-9]/g, "")
                                .toUpperCase()
                                .slice(0, 6);
                              setCode(v);
                              setJoinError(null);
                              setRoomError(null);
                            }}
                            maxLength={6}
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            className="pl-[2.75rem] font-mono text-sm tracking-widest min-h-[44px] bg-background border-border"
                          />
                        </div>

                        {/* Error slot */}
                        <p
                          role="alert"
                          aria-live="polite"
                          className="min-h-5 text-xs text-destructive leading-5"
                        >
                          {joinError ?? roomError ?? ""}
                        </p>
                      </div>

                      <Button
                        type="submit"
                        disabled={connStatus !== "connected" || pendingRoom !== null}
                        className="w-full min-h-[44px] text-sm font-semibold cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs"
                      >
                        {pendingRoom === code && pendingRoom !== null ? "Joining…" : "Join room"}
                      </Button>
                    </form>
                  </div>
                </div>
              </div>

              {/* ── Right Column: How a duel works card ── */}
              <div className="lg:col-span-3 xl:col-span-3 flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
                  <span
                    className="size-2 rounded-full bg-primary"
                    aria-hidden="true"
                  />
                  <span className="font-mono text-xs font-semibold text-foreground">
                    How It Works
                  </span>
                </div>

                <div className="p-5 sm:p-6 flex flex-col gap-4">
                  <h2 className="font-semibold text-base sm:text-lg text-foreground">
                    How a duel works
                  </h2>

                  <div className="flex flex-col gap-3">
                    {/* Step 1 */}
                    <div className="flex items-start gap-3 rounded-lg border border-border bg-card/60 p-3 shadow-xs">
                      <span
                        className="size-6 rounded-full bg-primary/10 border border-primary/25 text-primary
                                   font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5"
                      >
                        1
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-xs sm:text-sm text-foreground">
                          Create or join a room.
                        </span>
                        <span className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          Start a new match room or join with a 6-character code.
                        </span>
                      </div>
                    </div>

                    {/* Step 2 */}
                    <div className="flex items-start gap-3 rounded-lg border border-border bg-card/60 p-3 shadow-xs">
                      <span
                        className="size-6 rounded-full bg-primary/10 border border-primary/25 text-primary
                                   font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5"
                      >
                        2
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-xs sm:text-sm text-foreground">
                          Face your opponent.
                        </span>
                        <span className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          Enter the arena and get ready for simultaneous battle.
                        </span>
                      </div>
                    </div>

                    {/* Step 3 */}
                    <div className="flex items-start gap-3 rounded-lg border border-border bg-card/60 p-3 shadow-xs">
                      <span
                        className="size-6 rounded-full bg-primary/10 border border-primary/25 text-primary
                                   font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5"
                      >
                        3
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-xs sm:text-sm text-foreground">
                          Solve the problem in 15 minutes.
                        </span>
                        <span className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          Write and test your solution before the countdown ends.
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </main>
        </>
      )}
    </div>
  );
}
