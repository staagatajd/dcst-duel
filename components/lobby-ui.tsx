"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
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
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { socket } from "@/lib/socket";
import { pressStart2P } from "@/lib/fonts";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { MatchScreen, type MatchData } from "@/components/match-screen";

// Shared inner padding for every card.
const CARD_INNER = "p-7 flex flex-col gap-4 flex-1";

// ── Types ──────────────────────────────────────────────────────────────────
type ConnStatus = "connecting" | "connected" | "offline";

interface Player {
  username: string;
}

interface RoomState {
  roomCode: string;
  status: "waiting" | "ready" | "playing";
  hostUsername: string;
  players: Player[];
}

// ── Connection status pill ─────────────────────────────────────────────────
function StatusPill({ status }: { status: ConnStatus }) {
  if (status === "connected") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-success">
        <Wifi className="size-3.5" aria-hidden="true" />
        Connected
      </span>
    );
  }
  if (status === "connecting") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        Connecting…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-destructive">
      <WifiOff className="size-3.5" aria-hidden="true" />
      Offline
    </span>
  );
}

// ── Waiting room panel ─────────────────────────────────────────────────────
function WaitingRoom({
  roomState,
  username,
  matchStarting,
  starting,
  onLeave,
  onStart,
}: {
  roomState: RoomState;
  username: string;
  matchStarting: boolean;
  starting: boolean;
  onLeave: () => void;
  onStart: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copyCode = () => {
    navigator.clipboard.writeText(roomState.roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // True when this player is the host.
  const isHost = username === roomState.hostUsername;

  const statusText =
    roomState.players.length >= 2
      ? "Both players are here"
      : "Waiting for an opponent…";

  return (
    <Card className="border-border">
      <div className="p-7 flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold text-base text-foreground">Room</h2>
          {/* Show "Match starting…" banner when the server confirms the match is starting */}
          <p className="text-sm text-muted-foreground">
            {matchStarting ? "Match starting…" : statusText}
          </p>
        </div>

        {/* Room code with copy button */}
        <div className="flex items-center gap-3">
          <span className="font-mono text-2xl font-bold tracking-widest text-foreground">
            {roomState.roomCode}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={copyCode}
            aria-label="Copy room code"
            className="shrink-0 cursor-pointer"
          >
            {copied ? (
              <Check className="size-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>

        {/* Player list */}
        <div className="flex flex-col gap-2">
          {roomState.players.map((p, i) => (
            <div key={i} className="flex items-center gap-2 text-sm text-foreground">
              <span className="inline-block size-2 rounded-full bg-success shrink-0" />
              {p.username}
            </div>
          ))}
          {roomState.players.length < 2 && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="inline-block size-2 rounded-full border border-border shrink-0" />
              Waiting…
            </div>
          )}
        </div>

        {/* TODO: render match screen here when roomState.status === "ready" */}

        {/* Host sees "Start match"; guest sees a waiting line. Hidden while match is starting. */}
        {!matchStarting && (
          isHost ? (
            <Button
              onClick={onStart}
              disabled={roomState.players.length < 2 || starting}
              className="w-full text-sm cursor-pointer"
            >
              {starting ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  Starting…
                </>
              ) : (
                "Start match"
              )}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground text-center">
              Waiting for the host to start
            </p>
          )
        )}

        <Button
          variant="destructive"
          onClick={onLeave}
          className="w-full text-sm cursor-pointer"
        >
          Leave room
        </Button>
      </div>
    </Card>
  );
}

// ── LobbyUI — receives server-fetched profile data as props ────────────────
interface LobbyUIProps {
  username: string;
  wins: number;
  losses: number;
}

export function LobbyUI({ username, wins, losses }: LobbyUIProps) {
  const router = useRouter();

  const [connStatus, setConnStatus] = useState<ConnStatus>("connecting");
  const [fatalMsg, setFatalMsg] = useState<string | null>(null);

  // null = lobby view; non-null = waiting room view
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  // Non-null while a match is in progress. Replaces the old matchStarting boolean.
  const [matchData, setMatchData] = useState<MatchData | null>(null);
  // True from the moment the host clicks "Start match" until the server responds.
  const [starting, setStarting] = useState(false);
  // Holds the safety-timeout id so we can cancel it if the server responds first.
  const startingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [code, setCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  // Tracks whether we've already retried after "Already connected" error.
  const retryDone = useRef(false);
  // Tracks whether the logout button is loading.
  const [logoutLoading, setLogoutLoading] = useState(false);
  // Ref so socket listeners can read the latest roomState without stale closure.
  const roomStateRef = useRef<RoomState | null>(null);
  useEffect(() => { roomStateRef.current = roomState; }, [roomState]);

  // ── Connect on mount, disconnect on unmount ──────────────────────────────
  useEffect(() => {
    let cancelled = false;

    async function connect() {
      const supabase = createClient();
      // Read the session token right before connecting — never use service role key.
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (cancelled) return; // React dev-mode strict cleanup fired already

      if (!session?.access_token) {
        router.push("/");
        return;
      }

      socket.auth = { token: session.access_token };
      socket.connect();
    }

    connect();

    return () => {
      cancelled = true;
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Socket event listeners ───────────────────────────────────────────────
  useEffect(() => {
    function onConnect() {
      setConnStatus("connected");
      setFatalMsg(null);
      retryDone.current = false;
    }

    function onDisconnect() {
      setConnStatus("offline");
    }

    function onConnectError(err: Error) {
      const msg = err.message;

      if (msg === "Unauthorized") {
        // Token rejected — redirect to login.
        socket.disconnect();
        router.push("/");
        return;
      }

      if (msg === "Already connected in another tab") {
        if (!retryDone.current) {
          // React dev-mode fires effects twice; wait 500 ms and retry once.
          retryDone.current = true;
          setTimeout(() => {
            if (socket.disconnected) socket.connect();
          }, 500);
        } else {
          // Still failing after retry — show the message.
          setFatalMsg("You are already connected in another tab.");
          setConnStatus("offline");
        }
        return;
      }

      setConnStatus("offline");
    }

    function onRoomCreated({ roomCode }: { roomCode: string }) {
      setRoomState({ roomCode, status: "waiting", hostUsername: "", players: [] });
      setRoomError(null);
      setMatchData(null); // reset on new room
      setStarting(false);
    }

    function onRoomJoined({ roomCode }: { roomCode: string }) {
      setRoomState({ roomCode, status: "waiting", hostUsername: "", players: [] });
      setRoomError(null);
      setMatchData(null); // reset on join
      setStarting(false);
    }

    function onRoomState(state: RoomState) {
      const prev = roomStateRef.current;

      // If the room is no longer "playing", clear any active match data.
      if (state.status !== "playing") {
        setMatchData(null);
        setStarting(false); // server resolved the start attempt
      }

      // "Opponent left" toast — only when a guest dropped out (not the host,
      // whose departure triggers "room-closed" instead).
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
    }

    function onRoomError(message: string) {
      // If already in a room, show as a toast; otherwise use the lobby error slot.
      if (roomStateRef.current !== null) {
        toast.error(message);
      } else {
        setRoomError(message);
      }
      setStarting(false); // re-enable the button on error
    }

    function onRoomClosed({ reason: _reason, hostUsername }: { reason: string; hostUsername?: string }) {
      // Resolve the host's name before clearing state.
      const hostName =
        (hostUsername && hostUsername.trim()) ||
        roomStateRef.current?.hostUsername ||
        "The host";
      setRoomState(null);
      setMatchData(null); // reset when room closes
      setStarting(false);
      toast("Host left", {
        description: `${hostName} left the room`,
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

    // Server fires this when the match is ready — store the full payload.
    function onMatchStarting(data: MatchData) {
      setMatchData(data);
      setStarting(false); // match confirmed, no longer pending
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("room-created", onRoomCreated);
    socket.on("room-joined", onRoomJoined);
    socket.on("room-state", onRoomState);
    socket.on("room-error", onRoomError);
    socket.on("room-closed", onRoomClosed);
    socket.on("match-starting", onMatchStarting);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("room-created", onRoomCreated);
      socket.off("room-joined", onRoomJoined);
      socket.off("room-state", onRoomState);
      socket.off("room-error", onRoomError);
      socket.off("room-closed", onRoomClosed);
      socket.off("match-starting", onMatchStarting);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Disconnect socket when the user logs out ─────────────────────────────
  useEffect(() => {
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        socket.disconnect();
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // ── Logout handler ───────────────────────────────────────────────────────
  const handleLogout = async () => {
    setLogoutLoading(true);
    const supabase = createClient();
    await supabase.auth.signOut(); // triggers SIGNED_OUT → socket.disconnect()
    router.push("/");
    router.refresh();
  };

  // ── Room actions ─────────────────────────────────────────────────────────
  const handleCreate = useCallback(() => {
    setRoomError(null);
    socket.emit("create-room");
  }, []);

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
      socket.emit("join-room", { roomCode: code });
    },
    [code]
  );

  const handleLeave = useCallback(() => {
    socket.emit("leave-room");
    setRoomState(null);
    setMatchData(null); // reset when leaving
    setStarting(false);
  }, []);

  // Emit "start-match" — server validates host identity.
  const handleStart = useCallback(() => {
    setStarting(true);
    socket.emit("start-match");
    // Safety net: if the server never responds, unlock the button after 15 s.
    if (startingTimeoutRef.current) clearTimeout(startingTimeoutRef.current);
    startingTimeoutRef.current = setTimeout(() => setStarting(false), 15_000);
  }, []);

  const inRoom = roomState !== null;

  // Derive opponent username from room state (the other player).
  const opponentUsername =
    roomState?.players.find((p) => p.username !== username)?.username ?? "Opponent";

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col min-h-full">
      <Toaster position="top-center" />

      {/* While a match is active the MatchScreen renders its own full-page
          layout with its own arena header, so we hide the lobby top bar and
          welcome card entirely. The Toaster stays mounted above everything. */}
      {matchData ? (
        <MatchScreen
          matchData={matchData}
          onLeave={handleLeave}
          myUsername={username}
          myWins={wins}
          myLosses={losses}
          opponentUsername={opponentUsername}
          statusPill={<StatusPill status={connStatus} />}
        />
      ) : (
        <>
      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <header className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-card">
        {/* Logo */}
        <span
          className={`${pressStart2P.className} text-sm uppercase text-foreground select-none tracking-tight leading-none`}
        >
          DCST Duel
        </span>

        {/* Right side: status pill + username + logout */}
        <div className="flex items-center gap-3">
          <StatusPill status={connStatus} />
          <span className="text-xs text-muted-foreground hidden sm:inline">
            {username}
          </span>
          <Button
            onClick={handleLogout}
            variant="outline"
            disabled={logoutLoading}
            aria-label="Log out"
            className="text-xs font-semibold gap-1.5 cursor-pointer"
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">
              {logoutLoading ? "Logging out…" : "Log out"}
            </span>
          </Button>
        </div>
      </header>

      {/* ── Main content ────────────────────────────────────────────────── */}
      <main className="flex flex-1 items-start justify-center px-5 pt-10 pb-10">
        <div className="flex flex-col gap-5 w-full max-w-2xl">

          {/* Welcome card */}
          <Card className="border-border">
            <div className="p-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h1 className="font-semibold text-lg text-foreground leading-snug">
                  Welcome, <span className="text-primary">{username}</span>
                </h1>
                <p className="text-sm text-muted-foreground">
                  Ready to code? Create a room or join your friend.
                </p>
              </div>

              {/* Stat boxes */}
              <div className="flex gap-3 shrink-0">
                <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-muted/30 px-5 py-3 min-w-[72px]">
                  <span className="text-xs text-muted-foreground tracking-wider">
                    Wins
                  </span>
                  <span className="font-mono font-bold text-xl text-success leading-none">
                    {wins}
                  </span>
                </div>
                <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-muted/30 px-5 py-3 min-w-[72px]">
                  <span className="text-xs text-muted-foreground tracking-wider">
                    Losses
                  </span>
                  <span className="font-mono font-bold text-xl text-destructive leading-none">
                    {losses}
                  </span>
                </div>
              </div>
            </div>
          </Card>

          {/* Fatal connection error */}
          {fatalMsg && (
            <p className="text-xs text-destructive text-center">{fatalMsg}</p>
          )}

          {/* Match screen, waiting room, or action cards */}
          {inRoom ? (
            matchData ? null : ( // matchData branch handled above
              <WaitingRoom roomState={roomState} username={username} matchStarting={false} starting={starting} onLeave={handleLeave} onStart={handleStart} />
            )
          ) : (
            <div className="flex flex-col sm:flex-row gap-5 items-stretch">

              {/* Create Room card */}
              <Card className="flex-1 border-border flex flex-col">
                <div className={CARD_INNER}>
                  <Plus className="size-6 text-primary" aria-hidden="true" />
                  <div className="flex flex-col gap-1">
                    <h2 className="font-semibold text-base text-foreground">
                      Create a room
                    </h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Get a code and share it with a friend.
                    </p>
                  </div>
                  <div className="mt-auto flex flex-col gap-2">
                    <Button
                      onClick={handleCreate}
                      disabled={connStatus !== "connected"}
                      className="w-full text-sm cursor-pointer"
                    >
                      Create room
                    </Button>
                  </div>
                </div>
              </Card>

              {/* Join Room card */}
              <Card className="flex-1 border-border flex flex-col">
                <div className={CARD_INNER}>
                  <Users className="size-6 text-primary" aria-hidden="true" />
                  <h2 className="font-semibold text-base text-foreground">
                    Join a room
                  </h2>

                  <form
                    onSubmit={handleJoin}
                    noValidate
                    className="mt-auto flex flex-col gap-3"
                  >
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor="room-code"
                        className="text-sm font-medium text-muted-foreground"
                      >
                        Room code
                      </Label>

                      {/* Input with Hash icon + thin divider */}
                      <div className="relative">
                        <span className="pointer-events-none absolute left-0 inset-y-0 flex items-center pl-3">
                          <Hash
                            className="size-[15px] text-muted-foreground"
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
                          className="pl-[2.75rem] font-mono text-sm tracking-widest"
                        />
                      </div>

                      {/* Fixed-height error slot — shows validation or server error */}
                      <p
                        role="alert"
                        aria-live="polite"
                        className="h-5 text-xs text-destructive leading-5"
                      >
                        {joinError ?? roomError ?? ""}
                      </p>
                    </div>

                    <Button
                      type="submit"
                      disabled={connStatus !== "connected"}
                      className="w-full text-sm cursor-pointer"
                    >
                      Join room
                    </Button>
                  </form>
                </div>
              </Card>

            </div>
          )}
        </div>
      </main>
        </>
      )}
    </div>
  );
}
