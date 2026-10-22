"use client";

import { useState } from "react";
import { Hash, Plus, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/*
 * Shared inner padding used on every card so they all feel the same.
 * Using a plain div with this class instead of CardContent avoids the
 * double-padding that comes from Card's own py-(--card-spacing) plus
 * CardContent's extra padding.
 */
const CARD_INNER = "p-7 flex flex-col gap-4 flex-1";

/* ── Create Room card ──────────────────────────────────────────────────── */
function CreateRoomCard() {
  // Shows "Coming soon" after the button is clicked.
  // TODO: Replace this with a Socket.IO room-creation call when the server is ready.
  const [message, setMessage] = useState<string | null>(null);

  const handleCreate = () => {
    setMessage("Coming soon");
  };

  return (
    <Card className="flex-1 border-border flex flex-col">
      <div className={CARD_INNER}>
        {/* Icon + title */}
        <Plus className="size-6 text-primary" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold text-base text-foreground">
            Create a room
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Get a code and share it with a friend.
          </p>
        </div>

        {/* Button pinned to the bottom */}
        <div className="mt-auto flex flex-col gap-2">
          <Button
            onClick={handleCreate}
            className="w-full text-sm cursor-pointer"
          >
            Create room
          </Button>
          {/* Feedback */}
          {message && (
            <p className="text-center text-xs text-muted-foreground">
              {message}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ── Join Room card ────────────────────────────────────────────────────── */
function JoinRoomCard() {
  const [code, setCode] = useState("");
  // Error is only shown after the user clicks "Join room".
  const [error, setError] = useState<string | null>(null);
  // Shows "Coming soon" after a valid submission.
  // TODO: Replace this with a Socket.IO room-join call when the server is ready.
  const [message, setMessage] = useState<string | null>(null);

  // Force uppercase, alphanumeric only, max 6 chars. Clear error on every keystroke.
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, 6);
    setCode(value);
    setError(null);   // clear when user types
    setMessage(null);
  };

  const handleJoin = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Pre-flight validation — noValidate on the form suppresses browser tooltips.
    if (code.trim() === "") {
      setError("Enter a room code.");
      return;
    }
    if (code.length !== 6) {
      setError("Room codes have 6 characters.");
      return;
    }
    setError(null);
    // TODO: Replace with Socket.IO join-room call.
    setMessage("Coming soon");
  };

  return (
    <Card className="flex-1 border-border flex flex-col">
      <div className={CARD_INNER}>
        {/* Icon + title */}
        <Users className="size-6 text-primary" aria-hidden="true" />
        <h2 className="font-semibold text-base text-foreground">
          Join a room
        </h2>

        {/* Form pinned to the bottom */}
        <form onSubmit={handleJoin} noValidate className="mt-auto flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="room-code" className="text-sm font-medium text-muted-foreground">
              Room code
            </Label>

            {/* Input with Hash icon + thin divider */}
            <div className="relative">
              <span className="pointer-events-none absolute left-0 inset-y-0 flex items-center pl-3">
                <Hash className="size-[15px] text-muted-foreground" aria-hidden="true" />
                <span aria-hidden="true" className="ml-2.5 inline-block h-4 w-px bg-border opacity-60" />
              </span>
              <Input
                id="room-code"
                type="text"
                placeholder="ABC123"
                value={code}
                onChange={handleChange}
                maxLength={6}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                /* font-mono + letter spacing so the code looks like a code */
                className="pl-[2.75rem] font-mono text-sm tracking-widest"
              />
            </div>

            {/*
              Fixed-height error slot (~20 px) so the button never shifts.
              The error only appears after "Join room" is clicked.
            */}
            <p
              role="alert"
              aria-live="polite"
              className="h-5 text-xs text-destructive leading-5"
            >
              {error ?? ""}
            </p>
          </div>

          <Button
            type="submit"
            className="w-full text-sm cursor-pointer"
          >
            Join room
          </Button>
        </form>

        {/* Feedback message (shown below button after valid submission) */}
        {message && (
          <p className="text-center text-xs text-muted-foreground">
            {message}
          </p>
        )}
      </div>
    </Card>
  );
}

/* ── Exported lobby UI (receives server-fetched data as props) ─────────── */
interface LobbyUIProps {
  username: string;
  wins: number;
  losses: number;
}

export function LobbyUI({ username, wins, losses }: LobbyUIProps) {
  return (
    /* Main content column, centred on screen */
    <div className="flex flex-col gap-5 w-full max-w-2xl">

      {/* ── Welcome card ─────────────────────────────────────────────── */}
      <Card className="border-border">
        <div className="p-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          {/* Heading + subtitle */}
          <div className="flex flex-col gap-1">
            <h1 className="font-semibold text-lg text-foreground leading-snug">
              Welcome, <span className="text-primary">{username}</span>
            </h1>
            <p className="text-sm text-muted-foreground">
              Ready to code? Create a room or join your friend.
            </p>
          </div>

          {/* Stat boxes — numbers stay font-mono, labels use sans */}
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

      {/* ── Action cards row ─────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row gap-5 items-stretch">
        <CreateRoomCard />
        <JoinRoomCard />
      </div>
    </div>
  );
}
