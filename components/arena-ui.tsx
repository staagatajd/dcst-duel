"use client";

import React from "react";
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

/**
 * Slanted battle players bar matching match-screen.tsx:
 * - Slanted purple panel on left for player
 * - Glowing VS badge in the center
 * - Slanted red panel on right for opponent (with pulsing dot when waiting)
 */
export function ArenaPlayersBar({
  myUsername,
  myWins,
  myLosses,
  myRating,
  opponentUsername,
  opponentRating,
}: {
  myUsername: string;
  myWins?: number;
  myLosses?: number;
  myRating?: number;
  opponentUsername?: string | null;
  opponentRating?: number;
}) {
  const hasOpponent = Boolean(opponentUsername && opponentUsername.trim().length > 0);

  return (
    <div
      className="relative flex items-center justify-center min-h-[76px] sm:min-h-[82px] px-3 py-2.5
                 border-b border-border overflow-hidden bg-card/60 shrink-0"
      style={streakBackground("--primary", 5)}
    >
      {/* Background diagonal streaks flanking the player panels */}
      <div
        aria-hidden="true"
        className="hidden md:block absolute left-12 top-0 bottom-0 w-10 bg-primary/10 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden md:block absolute left-28 top-0 bottom-0 w-3 bg-primary/15 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden md:block absolute right-12 top-0 bottom-0 w-10 bg-destructive/10 skew-x-[-25deg] pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden md:block absolute right-28 top-0 bottom-0 w-3 bg-destructive/15 skew-x-[-25deg] pointer-events-none"
      />

      {/* Centered battle matchup container */}
      <div className="relative z-10 flex items-center justify-center w-full max-w-3xl gap-2 sm:gap-4 px-1">
        {/* ── Me (left panel, purple tint, slanted toward VS) ── */}
        <div
          className="relative flex-1 min-w-0 max-w-[210px] sm:max-w-[270px] h-16 sm:h-[72px]
                     flex items-center rounded-l-lg sm:rounded-l-xl border-y border-l border-primary/75
                     bg-primary/10 overflow-hidden"
          style={{
            clipPath: "polygon(0 0, calc(100% - 18px) 0, 100% 100%, 0 100%)",
          }}
        >
          {/* Diagonal streaks inside player panel */}
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none opacity-25"
            style={streakBackground("--primary", 16)}
          />

          {/* Slanted right edge brighter purple border */}
          <svg
            className="absolute right-0 top-0 bottom-0 h-full w-[18px] pointer-events-none"
            viewBox="0 0 18 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1="0"
              y1="0"
              x2="18"
              y2="100"
              stroke="color-mix(in oklch, var(--primary) 85%, white)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* Content: Avatar + You label + Name + Record */}
          <div className="relative z-10 flex items-center gap-2 sm:gap-3 pl-2 sm:pl-3.5 pr-5 sm:pr-6 min-w-0">
            <div
              className="size-11 sm:size-12 rounded-full flex items-center justify-center
                         font-mono font-bold text-sm sm:text-base shrink-0 border border-primary/60
                         text-primary-foreground select-none shadow-xs"
              style={{
                background:
                  "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 65%, black))",
              }}
              aria-hidden="true"
            >
              {initials(myUsername)}
            </div>

            <div className="flex flex-col min-w-0 justify-center">
              <span className="text-xs text-muted-foreground leading-none">
                You
              </span>
              <span className="font-bold text-xs sm:text-sm text-foreground truncate leading-tight mt-0.5">
                {myUsername || "You"}
              </span>
              <div className="flex items-center gap-1.5 font-mono text-xs leading-none mt-1">
                {myRating !== undefined && (
                  <>
                    <span className="text-foreground font-medium">{myRating}</span>
                    <span className="text-muted-foreground/60">·</span>
                  </>
                )}
                {myWins !== undefined && myLosses !== undefined && (
                  <>
                    <span className="text-success font-medium">{myWins}W</span>
                    <span className="text-muted-foreground/60">·</span>
                    <span className="text-destructive font-medium">{myLosses}L</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── VS Center badge ── */}
        <div className="flex flex-col items-center justify-center shrink-0 px-2 sm:px-3 select-none">
          <span
            className={`${pressStart2P.className} text-base sm:text-2xl text-primary drop-shadow-[0_0_6px_color-mix(in_oklch,var(--primary)_40%,transparent)]`}
          >
            VS
          </span>
        </div>

        {/* ── Opponent (right panel, red tint, slanted toward VS) ── */}
        <div
          className="relative flex-1 min-w-0 max-w-[210px] sm:max-w-[270px] h-16 sm:h-[72px]
                     flex items-center justify-end rounded-r-lg sm:rounded-r-xl border-y border-r border-destructive/75
                     bg-destructive/10 overflow-hidden"
          style={{
            clipPath: "polygon(18px 0, 100% 0, 100% 100%, 0 100%)",
          }}
        >
          {/* Diagonal streaks inside player panel */}
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none opacity-25"
            style={streakBackground("--destructive", 16)}
          />

          {/* Slanted left edge brighter red border */}
          <svg
            className="absolute left-0 top-0 bottom-0 h-full w-[18px] pointer-events-none"
            viewBox="0 0 18 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1="18"
              y1="0"
              x2="0"
              y2="100"
              stroke="color-mix(in oklch, var(--destructive) 85%, white)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* Content: Opponent info or waiting empty state */}
          {hasOpponent ? (
            <div className="relative z-10 flex items-center justify-end gap-2 sm:gap-3 pl-5 sm:pl-6 pr-2 sm:pr-3.5 min-w-0">
              <div className="flex flex-col items-end min-w-0 justify-center">
                <span className="text-xs text-muted-foreground leading-none">
                  Opponent
                </span>
                <span className="font-bold text-xs sm:text-sm text-foreground truncate leading-tight mt-0.5">
                  {opponentUsername}
                </span>
                {opponentRating !== undefined && (
                  <span aria-label={`Opponent rating ${opponentRating}`} className="font-mono text-xs font-semibold text-warning mt-1">
                    {opponentRating}
                  </span>
                )}
              </div>

              <div
                className="size-11 sm:size-12 rounded-full flex items-center justify-center
                           font-mono font-bold text-sm sm:text-base shrink-0 border border-destructive/60
                           text-foreground select-none shadow-xs"
                style={{
                  background:
                    "linear-gradient(135deg, color-mix(in oklch, var(--destructive) 75%, black), color-mix(in oklch, var(--destructive) 50%, black))",
                }}
                aria-hidden="true"
              >
                {initials(opponentUsername || "Opponent")}
              </div>
            </div>
          ) : (
            <div className="relative z-10 flex items-center justify-end gap-2 pl-5 sm:pl-6 pr-3 sm:pr-4 min-w-0">
              <span
                className="size-2 rounded-full bg-destructive animate-pulse shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs sm:text-sm text-muted-foreground font-medium truncate">
                Waiting for opponent…
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
