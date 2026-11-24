"use client";

import React from "react";
import { Hexagon } from "lucide-react";
import { pressStart2P } from "@/lib/fonts";

/**
 * Diagonal stripe pattern helper for backgrounds.
 * Directly copied from match-screen.tsx to ensure pixel-perfect style consistency.
 */
export const streakBackground = (colorVar: string, opacityPercent: number) => ({
  backgroundImage: `repeating-linear-gradient(
    135deg,
    color-mix(in oklch, var(${colorVar}) ${opacityPercent}%, transparent) 0px,
    color-mix(in oklch, var(${colorVar}) ${opacityPercent}%, transparent) 1px,
    transparent 1px,
    transparent 14px
  )`,
});

/**
 * Return the first 1 or 2 uppercase letters from a name for an avatar.
 * Directly copied from match-screen.tsx.
 */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

// Match and verdict views share the same scoreboard; waiting rooms keep their own layout.
export function MatchHeader({ children }: { children: React.ReactNode }) {
  return (
    <header className="duel-topbar">
      <div className="duel-brand">
        <span className={pressStart2P.className}>DCST DUEL</span>
        <span className="duel-format">1v1 Coding Arena</span>
      </div>
      <div className="duel-actions">{children}</div>
    </header>
  );
}

type RatingUnit = "DP" | "RP";

export function PlayerBadge({ name, className = "duel-avatar", hexagonal = false }: {
  name: string;
  className?: string;
  hexagonal?: boolean;
}) {
  return (
    <div className={className} aria-hidden="true">
      {hexagonal && <Hexagon strokeWidth={3} />}
      <Hexagon strokeWidth={1.5} />
      <span>{initials(name)}</span>
    </div>
  );
}

function PlayerCard({ opponent, name, rating, ratingUnit, children }: {
  opponent?: boolean;
  name: string;
  rating?: number;
  ratingUnit: RatingUnit;
  children?: React.ReactNode;
}) {
  const label = opponent ? "Opponent" : "You";
  return (
    <div className={`duel-player${opponent ? " duel-opponent" : ""}`}>
      <PlayerBadge name={name} />
      <div className="duel-identity">
        <span className="duel-role">{label}</span>
        <strong className="duel-name">{name || label}</strong>
        <div className="duel-record">
          {rating !== undefined && (
            <span aria-label={`${label} ${ratingUnit === "RP" ? "rating points" : "duel points"} ${rating}`}>
              {rating.toLocaleString(ratingUnit === "RP" ? "en-US" : undefined)} {ratingUnit}
            </span>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

export function MatchPlayers({ myUsername, myRating, myWins, myLosses, opponentUsername, opponentRating, ratingUnit = "DP", children }: {
  myUsername: string;
  myRating?: number;
  myWins?: number;
  myLosses?: number;
  opponentUsername: string;
  opponentRating?: number;
  ratingUnit?: RatingUnit;
  children: React.ReactNode;
}) {
  return (
    <div className="duel-scoreboard">
      <PlayerCard name={myUsername} rating={myRating} ratingUnit={ratingUnit}>
        {myWins !== undefined && myLosses !== undefined && (
          <span className="duel-wl"><span className="text-success">{myWins}W</span> · <span className="text-destructive">{myLosses}L</span></span>
        )}
      </PlayerCard>
      <div className="duel-clock">{children}</div>
      <PlayerCard opponent name={opponentUsername} rating={opponentRating} ratingUnit={ratingUnit} />
    </div>
  );
}

/**
 * Arena header component matching the match screen's top bar exactly:
 * - 56px (h-14) height
 * - Diagonal streaks background
 * - DCST DUEL logo in Press Start 2P font
 * - Divider and "1v1 Coding Arena" text
 * - Center slot (for status/timer)
 * - Right slot (for status pill, user, logout)
 */
export function ArenaHeader({
  centerContent,
  rightContent,
}: {
  centerContent?: React.ReactNode;
  rightContent?: React.ReactNode;
}) {
  return (
    <header
      className="sticky top-0 z-30 flex items-center justify-between gap-3 px-4 h-14
                 bg-card border-b border-border shadow-xs shrink-0 relative overflow-hidden"
      style={streakBackground("--primary", 4)}
    >
      {/* Diagonal accent streaks in header */}
      <div
        aria-hidden="true"
        className="hidden sm:block absolute left-48 top-0 bottom-0 w-8 bg-primary/10 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden sm:block absolute left-60 top-0 bottom-0 w-2 bg-primary/15 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden sm:block absolute right-52 top-0 bottom-0 w-8 bg-primary/10 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden sm:block absolute right-64 top-0 bottom-0 w-2 bg-primary/15 skew-x-[-25deg] pointer-events-none"
      />

      {/* Left — DCST DUEL in all caps + arena label */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0 relative z-10">
        <span
          className={`${pressStart2P.className} text-xs leading-none text-foreground
                      tracking-wider select-none whitespace-nowrap`}
        >
          DCST DUEL
        </span>
        <span
          aria-hidden="true"
          className="hidden sm:inline-block h-4 w-px bg-border opacity-60"
        />
        <span className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap">
          1v1 Coding Arena
        </span>
      </div>

      {/* Center slot — used for timer in match screen, or room status in lobby */}
      <div className="flex items-center justify-center shrink-0 relative z-10">
        {centerContent}
      </div>

      {/* Right slot — status pill, username, and action buttons */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0 relative z-10">
        {rightContent}
      </div>
    </header>
  );
}
