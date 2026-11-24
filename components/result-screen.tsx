"use client";

import React from "react";
import { ArrowRight, MoveRight, RefreshCw } from "lucide-react";
import { pressStart2P } from "@/lib/fonts";
import { Button } from "@/components/ui/button";
import { MatchHeader, MatchPlayers } from "@/components/arena-ui";
import { ResultSprite } from "./result-sprite";
import "./result-screen.css";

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

const titles = {
  win: "VICTORY",
  draw: "DRAW",
  loss: "LOSE",
  cancelled: "MATCH CANCELLED",
};

const formatRating = new Intl.NumberFormat("en-US");

function RatingDelta({ change }: { change: number }) {
  const sign = change > 0 ? "+" : "−";
  return (
    <span className="result-delta" data-direction={Math.sign(change)}>
      {change === 0 ? "No change" : `${sign}${formatRating.format(Math.abs(change))} DP`}
    </span>
  );
}

function ScoreRow({ name, score }: { name: string; score: MatchResultData["yourBest"] }) {
  return (
    <div className="result-score-row">
      <dt>{name}</dt>
      <dd>{score.passed}/{score.total}</dd>
    </div>
  );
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
  const rematchDisabled = !canRematch || rematchReady;
  const opponentLeft = result.reason === "forfeit" && result.outcome === "win";
  const unavailableText = opponentLeft
    ? "Rematch unavailable. Your opponent left."
    : "Rematch unavailable. Return to the lobby to find another match.";

  return (
    <div className="duel result-screen">
      <MatchHeader>{statusPill}</MatchHeader>
      <main className="result-content">
        <MatchPlayers
          myUsername={myUsername}
          myRating={result.ratingAfter}
          opponentUsername={result.opponentUsername}
          opponentRating={result.opponentRating}
          ratingUnit="DP"
        >
          VS
        </MatchPlayers>
        <section className="result-panel" aria-labelledby="result-title">
          <div className="result-hero" data-outcome={result.outcome}>
            <div className="result-sprite"><ResultSprite outcome={result.outcome} /></div>
            <div className="result-verdict">
              <h1 id="result-title" className={pressStart2P.className}>{titles[result.outcome]}</h1>
              <p>{getReasonText(result.outcome, result.reason)}</p>
            </div>
            <div className="result-dots" aria-hidden="true">
              {Array.from({ length: 32 }, (_, i) => <span key={i} />)}
            </div>
          </div>
          <div className="result-stats">
            <section className="result-rating">
              <h2>Your rating</h2>
              <div className="result-rating-row">
                <span>{formatRating.format(result.ratingBefore)}</span>
                <MoveRight aria-label="to" role="img" strokeWidth={1.5} />
                <strong>{formatRating.format(result.ratingAfter)}</strong>
                <RatingDelta change={result.ratingChange} />
              </div>
            </section>
            <section className="result-tests">
              <h2>Tests passed</h2>
              <dl>
                <ScoreRow name={myUsername || "You"} score={result.yourBest} />
                <ScoreRow name={result.opponentUsername || "Opponent"} score={result.opponentBest} />
              </dl>
            </section>
          </div>
          <footer className="result-footer">
            <p role="status">
              {!canRematch ? unavailableText
                : rematchReady ? "You agreed to a rematch. Waiting for your opponent…"
                : opponentReady ? "Your opponent requested a rematch. Accept to start together."
                : "A rematch starts when both players agree."}
            </p>
            <div className="result-buttons">
              <Button
                onClick={onRematch}
                disabled={rematchDisabled}
                data-primary={!rematchDisabled}
              >
                {canRematch && <RefreshCw aria-hidden="true" />}
                {rematchReady ? "Waiting for opponent…" : opponentReady ? "Accept rematch" : "Rematch"}
              </Button>
              <Button onClick={onBackToLobby} data-primary={rematchDisabled}>
                Return to lobby <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </footer>
        </section>
      </main>
    </div>
  );
}
