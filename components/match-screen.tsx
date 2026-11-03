"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

// Shape of what the server sends in "match-starting".
export interface MatchData {
  roomCode: string;
  problem: {
    title: string;
    description: string;
    samples: { input: string; expectedOutput: string }[];
  };
  endsAt: number;     // server clock ms when the match ends
  serverNow: number;  // server clock ms when the event was sent
}

// Format remaining seconds as mm:ss.
function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

interface MatchScreenProps {
  matchData: MatchData;
  onLeave: () => void;
}

export function MatchScreen({ matchData, onLeave }: MatchScreenProps) {
  const { problem, endsAt, serverNow } = matchData;

  // clockOffset keeps our local clock in sync with the server's clock.
  // offset = serverNow - Date.now() at the moment the event arrived.
  const [clockOffset] = useState(() => serverNow - Date.now());
  const [remainingMs, setRemainingMs] = useState(
    () => endsAt - (Date.now() + clockOffset)
  );

  // Tick ~4 times per second using the server-corrected clock.
  useEffect(() => {
    const id = setInterval(() => {
      setRemainingMs(endsAt - (Date.now() + clockOffset));
    }, 250);
    return () => clearInterval(id);
  }, [endsAt, clockOffset]);

  const remainingSec = remainingMs / 1000;
  const timesUp = remainingSec <= 0;

  // Pick a timer colour based on how much time is left.
  let timerClass = "text-foreground";
  if (remainingSec < 10) timerClass = "text-destructive";
  else if (remainingSec < 60) timerClass = "text-warning";

  return (
    <div className="flex flex-col gap-5">
      {/* ── Top row: title + countdown ─────────────────────────────────── */}
      <Card className="border-border">
        <div className="p-5 flex items-center justify-between gap-4 flex-wrap">
          <h2 className="font-semibold text-lg text-foreground leading-snug">
            {problem.title}
          </h2>
          <span className={`font-mono text-2xl font-bold tabular-nums ${timerClass}`}>
            {timesUp ? "Time's up" : formatTime(remainingSec)}
          </span>
        </div>
      </Card>

      {/* ── Problem description ────────────────────────────────────────── */}
      <Card className="border-border">
        <div className="p-5 flex flex-col gap-2">
          <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">
            Problem
          </h3>
          {/* Render as plain text with preserved whitespace — no external packages. */}
          <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">
            {problem.description}
          </p>
        </div>
      </Card>

      {/* ── Sample test cases ─────────────────────────────────────────── */}
      {problem.samples.length > 0 && (
        <Card className="border-border">
          <div className="p-5 flex flex-col gap-4">
            <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">
              Sample tests
            </h3>
            {problem.samples.map((sample, i) => (
              <div key={i} className="flex flex-col gap-2">
                <p className="text-xs font-semibold text-muted-foreground">
                  Sample {i + 1}
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">Input</span>
                    <pre className="font-mono text-xs bg-muted rounded-md p-3 overflow-x-auto text-foreground whitespace-pre-wrap">
                      {sample.input}
                    </pre>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">Expected output</span>
                    <pre className="font-mono text-xs bg-muted rounded-md p-3 overflow-x-auto text-foreground whitespace-pre-wrap">
                      {sample.expectedOutput}
                    </pre>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ── Code editor placeholder ────────────────────────────────────── */}
      <Card className="border-border border-dashed">
        <div className="p-10 flex items-center justify-center">
          <p className="text-sm text-muted-foreground">Code editor coming next</p>
        </div>
      </Card>

      {/* ── Leave match button ─────────────────────────────────────────── */}
      <Button
        variant="destructive"
        onClick={onLeave}
        className="w-full text-sm cursor-pointer"
      >
        Leave match
      </Button>
    </div>
  );
}
