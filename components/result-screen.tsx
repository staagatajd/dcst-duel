"use client";

import React from "react";
import { pressStart2P } from "@/lib/fonts";
import { Button } from "@/components/ui/button";
import {
  ArenaHeader,
  ArenaPlayersBar,
  streakBackground,
} from "@/components/arena-ui";

export interface MatchResultData {
  outcome: "win" | "loss" | "draw" | "cancelled";
  reason: "accepted" | "time_up" | "forfeit" | "cancelled";
  ratingBefore: number;
  ratingAfter: number;
  ratingChange: number;
  opponentUsername: string;
  opponentRating: number;
  yourBest: { passed: number; total: number };
  opponentBest: { passed: number; total: number };
}

interface ResultScreenProps {
  result: MatchResultData;
  myUsername: string;
  statusPill?: React.ReactNode;
  onRematch: () => void;
  canRematch: boolean;
  rematchReady: boolean;
  opponentReady: boolean;
  onBackToLobby: () => void;
}

function getReasonText(
  outcome: "win" | "loss" | "draw" | "cancelled",
  reason: "accepted" | "time_up" | "forfeit" | "cancelled"
): string {
  if (outcome === "cancelled" || reason === "cancelled") {
    return "Match cancelled. No rating change.";
  }
  if (reason === "accepted") {
    return outcome === "win"
      ? "You solved every test first"
      : "Your opponent solved it first";
  }
  if (reason === "time_up") {
    return "Time ran out";
  }
  if (reason === "forfeit") {
    return outcome === "win"
      ? "Your opponent left the match"
      : "You left the match";
  }
  return "Match finished";
}

export function ResultScreen({
  result,
  myUsername,
  statusPill,
  onRematch,
  canRematch,
  rematchReady,
  opponentReady,
  onBackToLobby,
}: ResultScreenProps) {
  const reasonText = getReasonText(result.outcome, result.reason);

  // Big outcome title & theme color class
  let titleText = "MATCH RESULT";
  let titleColorClass = "text-foreground";

  if (result.outcome === "win") {
    titleText = "VICTORY";
    titleColorClass =
      "text-success drop-shadow-[0_0_12px_color-mix(in_oklch,var(--success)_40%,transparent)]";
  } else if (result.outcome === "loss") {
    titleText = "DEFEAT";
    titleColorClass =
      "text-destructive drop-shadow-[0_0_12px_color-mix(in_oklch,var(--destructive)_40%,transparent)]";
  } else if (result.outcome === "draw") {
    titleText = "DRAW";
    titleColorClass =
      "text-warning drop-shadow-[0_0_12px_color-mix(in_oklch,var(--warning)_40%,transparent)]";
  } else if (result.outcome === "cancelled") {
    titleText = "MATCH CANCELLED";
    titleColorClass = "text-muted-foreground";
  }

  return (
    <div className="flex flex-col min-h-[100dvh] bg-background">
      {/* ── Arena Header ────────────────────────────────────────── */}
      <ArenaHeader
        centerContent={
          <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-border bg-muted/40 font-mono text-xs text-muted-foreground select-none">
            <span
              className={`size-1.5 rounded-full ${
                result.outcome === "win"
                  ? "bg-success animate-pulse"
                  : result.outcome === "loss"
                  ? "bg-destructive"
                  : result.outcome === "draw"
                  ? "bg-warning"
                  : "bg-muted-foreground"
              }`}
              aria-hidden="true"
            />
            <span>MATCH RESULT</span>
          </div>
        }
        rightContent={statusPill}
      />

      {/* ── Slanted Players Bar (same style as match screen) ────── */}
      <ArenaPlayersBar
        myUsername={myUsername}
        myRating={result.ratingAfter}
        opponentUsername={result.opponentUsername}
        opponentRating={result.opponentRating}
      />

      {/* ── Main content area ───────────────────────────────────── */}
      <main className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-lg flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
          {/* Card header bar */}
          <div className="flex items-center gap-2 px-4 py-3 bg-muted/50 border-b border-border">
            <span
              className={`size-2 rounded-full ${
                result.outcome === "win"
                  ? "bg-success"
                  : result.outcome === "loss"
                  ? "bg-destructive"
                  : result.outcome === "draw"
                  ? "bg-warning"
                  : "bg-muted-foreground"
              }`}
              aria-hidden="true"
            />
            <span className="font-mono text-xs font-semibold text-foreground">
              Final Verdict
            </span>
          </div>

          {/* Card body */}
          <div className="p-6 sm:p-8 flex flex-col items-center gap-6 text-center">
            {/* Big outcome title */}
            <div className="flex flex-col items-center gap-2">
              <h1
                className={`${pressStart2P.className} text-2xl sm:text-3xl lg:text-4xl leading-tight tracking-wider ${titleColorClass}`}
              >
                {titleText}
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground font-medium">
                {reasonText}
              </p>
            </div>

            {/* Rating block */}
            <div
              className="w-full flex flex-col items-center gap-2.5 p-4 sm:p-5 rounded-xl border border-border bg-card/60 shadow-xs relative overflow-hidden"
              style={streakBackground("--primary", 4)}
            >
              <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium">
                Rating
              </span>
              <div className="flex items-center justify-center gap-3 font-mono">
                <span className="text-lg sm:text-xl text-muted-foreground font-medium">
                  {result.ratingBefore}
                </span>
                <span className="text-muted-foreground/60 text-base sm:text-lg">
                  →
                </span>
                <span className="text-2xl sm:text-3xl font-bold text-foreground">
                  {result.ratingAfter}
                </span>
                {result.outcome !== "draw" && <span
                  className={`text-xs sm:text-sm font-bold px-2 py-0.5 rounded border ${
                    result.ratingChange > 0
                      ? "bg-success/10 text-success border-success/30"
                      : result.ratingChange < 0
                      ? "bg-destructive/10 text-destructive border-destructive/30"
                      : "bg-muted text-muted-foreground border-border"
                  }`}
                >
                  {result.ratingChange > 0
                    ? `+${result.ratingChange}`
                    : result.ratingChange < 0
                    ? `${result.ratingChange}`
                    : "±0"}
                </span>}
              </div>
              {result.outcome === "draw" && (
                <span className="text-xs text-muted-foreground">No rating change</span>
              )}
            </div>

            {/* Both players' best scores */}
            <div className="w-full flex flex-col gap-2">
              <span className="font-mono text-xs text-muted-foreground font-medium uppercase tracking-wider">
                Score Comparison
              </span>
              <div className="grid grid-cols-2 gap-3 w-full">
                <div className="flex flex-col items-center gap-1 p-3 sm:p-4 rounded-lg border border-primary/30 bg-primary/5">
                  <span className="text-xs text-muted-foreground font-medium truncate max-w-full">
                    {myUsername || "You"}
                  </span>
                  <span className="font-mono text-xl sm:text-2xl font-bold text-foreground">
                    {result.yourBest.passed}/{result.yourBest.total}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    tests passed
                  </span>
                </div>
                <div className="flex flex-col items-center gap-1 p-3 sm:p-4 rounded-lg border border-destructive/30 bg-destructive/5">
                  <span className="text-xs text-muted-foreground font-medium truncate max-w-full">
                    {result.opponentUsername || "Opponent"}
                  </span>
                  <span className="font-mono text-xl sm:text-2xl font-bold text-foreground">
                    {result.opponentBest.passed}/{result.opponentBest.total}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    tests passed
                  </span>
                </div>
              </div>
            </div>

            <p role="status" className="text-xs text-muted-foreground text-center">
              {!canRematch
                ? "Rematch unavailable. Return to the lobby to find another match."
                : rematchReady
                ? "You agreed to a rematch. Waiting for your opponent…"
                : opponentReady
                ? "Your opponent requested a rematch. Accept to start together."
                : "A rematch starts when both players agree."}
            </p>
            {/* Action buttons (44px min height for mobile tap targets) */}
            <div className="flex flex-col sm:flex-row gap-3 w-full pt-1">
              <Button
                onClick={onRematch}
                disabled={!canRematch || rematchReady}
                className="flex-1 min-h-[44px] text-sm font-semibold cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs"
              >
                {rematchReady ? "Waiting for opponent…" : opponentReady ? "Accept rematch" : "Rematch"}
              </Button>
              <Button
                variant="outline"
                onClick={onBackToLobby}
                className="flex-1 min-h-[44px] text-sm font-semibold cursor-pointer"
              >
                Back to lobby
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
