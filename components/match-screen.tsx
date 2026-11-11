"use client";

import { useEffect, useState, useRef } from "react";
import {
  Timer,
  LogOut,
  Code2,
  FileText,
  Terminal,
  FlaskConical,
  Play,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { pressStart2P } from "@/lib/fonts";
import { socket } from "@/lib/socket";
import { CodeEditor, type LanguageId } from "@/components/code-editor";
import { remainingMatchMs } from "@/lib/match-clock";

// Shape of what the server sends in "match-starting".
export interface MatchData {
  roomCode: string;
  roundNumber: number;
  problem: {
    title: string;
    description: string;
    samples: { input: string; expectedOutput: string }[];
  };
  endsAt: number;    // server clock ms when the match ends
  serverNow: number; // server clock ms when the event was sent
  clientDeadline: number; // monotonic client deadline captured on receipt
}

// Format remaining seconds as mm:ss.
function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

// Return the first 1 or 2 uppercase letters from a name for an avatar.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

// ── Lightweight custom markdown renderer ──────────────────────────────────
// Safely parses **bold**, `inline code`, and paragraphs without raw HTML or external packages.
function renderInlineMarkdown(text: string): React.ReactNode[] {
  const elements: React.ReactNode[] = [];
  // Match either inline code `code` or bold **bold**
  const regex = /(`([^`]+)`)|(\*\*([^*]+)\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(text.slice(lastIndex, match.index));
    }
    if (match[2] !== undefined) {
      // Inline code chip with muted background and mono font
      elements.push(
        <code
          key={`code-${key++}`}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground font-medium border border-border/50"
        >
          {match[2]}
        </code>
      );
    } else if (match[4] !== undefined) {
      // Bold text
      elements.push(
        <strong key={`bold-${key++}`} className="font-semibold text-foreground">
          {match[4]}
        </strong>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex));
  }

  return elements;
}

function MarkdownRenderer({ content }: { content: string }) {
  if (!content) return null;
  const paragraphs = content.trim().split(/\n{2,}/);

  return (
    <div className="space-y-3">
      {paragraphs.map((p, pIdx) => {
        const lines = p.split("\n");
        return (
          <p key={pIdx} className="text-sm text-foreground leading-relaxed">
            {lines.map((line, lIdx) => (
              <span key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInlineMarkdown(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

// ── Language tab list ─────────────────────────────────────────────────────
const LANGUAGES = [
  { id: "c" as LanguageId,      label: "C",      Icon: Code2 },
  { id: "cpp" as LanguageId,    label: "C++",    Icon: Code2 },
  { id: "java" as LanguageId,   label: "Java",   Icon: FileText },
  { id: "python" as LanguageId, label: "Python", Icon: FlaskConical },
] as const;

// Starter templates for each language reading from stdin and printing to stdout.
const INITIAL_TEMPLATES: Record<LanguageId, string> = {
  c: `#include <stdio.h>

int main() {
    // Read from standard input and print to standard output
    return 0;
}
`,
  cpp: `#include <iostream>

using namespace std;

int main() {
    // Read from standard input and print to standard output
    return 0;
}
`,
  java: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        // Read from standard input and print to standard output
    }
}
`,
  python: `# Read from standard input and print to standard output
`,
};

// Shape of submission result delivered by the socket.
export interface SubmissionResult {
  status: string;
  passedTests: number;
  totalTests: number;
  message?: string;
}

// Stored submission record with local timestamp.
export interface SubmissionHistoryItem extends SubmissionResult {
  id: string;
  timestamp: string;
}

// Convert status id to human-friendly text.
function formatStatusTitle(status: string): string {
  switch (status.toLowerCase()) {
    case "accepted":
      return "Accepted";
    case "wrong_answer":
    case "wrong-answer":
    case "wrong answer":
      return "Wrong answer";
    case "compile_error":
    case "compile-error":
    case "compile error":
      return "Compile error";
    case "runtime_error":
    case "runtime-error":
    case "runtime error":
      return "Runtime error";
    case "time_limit":
    case "time-limit":
    case "time_limit_exceeded":
    case "time limit exceeded":
      return "Time limit";
    default:
      return status.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

// Text color class based on submission status.
function getStatusColorClass(status: string): string {
  const s = status.toLowerCase();
  if (s === "accepted") {
    return "text-success";
  }
  if (s.includes("time") || s.includes("limit") || s.includes("warning")) {
    return "text-warning";
  }
  return "text-destructive";
}

// ── Problem tab list ──────────────────────────────────────────────────────
type ProblemTab = "problem" | "samples";

// ── Results tab list ──────────────────────────────────────────────────────
type ResultsTab = "results" | "console";

// ── Diagonal stripe pattern helper for backgrounds ────────────────────────
const streakBackground = (colorVar: string, opacityPercent: number) => ({
  backgroundImage: `repeating-linear-gradient(
    135deg,
    color-mix(in oklch, var(${colorVar}) ${opacityPercent}%, transparent) 0px,
    color-mix(in oklch, var(${colorVar}) ${opacityPercent}%, transparent) 1px,
    transparent 1px,
    transparent 14px
  )`,
});

// ── Props ─────────────────────────────────────────────────────────────────
interface MatchScreenProps {
  matchData: MatchData;
  onLeave: () => void;
  // Player identity and stats passed in from LobbyUI.
  myUsername: string;
  myWins: number;
  myLosses: number;
  myRating?: number;
  opponentUsername: string;
  opponentRating?: number;
  opponentDisconnectDeadline?: number | null;
  // Connection status pill — rendered inside our arena header.
  statusPill: React.ReactNode;
}

export function MatchScreen({
  matchData,
  onLeave,
  myUsername,
  myWins,
  myLosses,
  myRating,
  opponentUsername,
  opponentRating,
  opponentDisconnectDeadline = null,
  statusPill,
}: MatchScreenProps) {
  const { problem, clientDeadline } = matchData;

  // Use the deadline captured by the socket listener, even after delayed mounting.
  const [remainingMs, setRemainingMs] = useState(
    () => remainingMatchMs(clientDeadline)
  );

  useEffect(() => {
    const id = setInterval(() => {
      setRemainingMs(remainingMatchMs(clientDeadline));
    }, 250);
    return () => clearInterval(id);
  }, [clientDeadline]);

  const remainingSec = remainingMs / 1000;
  const timesUp = remainingSec <= 0;

  const [opponentSeconds, setOpponentSeconds] = useState(0);
  useEffect(() => {
    if (opponentDisconnectDeadline === null) return;
    const update = () => setOpponentSeconds(
      Math.ceil(remainingMatchMs(opponentDisconnectDeadline) / 1000)
    );
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [opponentDisconnectDeadline]);

  // Timer color — warning (amber) by default, destructive (red) under 10 s and at 0.
  let timerColor = "var(--warning)";
  if (remainingSec <= 10 || timesUp) {
    timerColor = "var(--destructive)";
  }

  // ── Local UI state ────────────────────────────────────────────────────
  const [problemTab, setProblemTab] = useState<ProblemTab>("problem");
  const [resultsTab, setResultsTab] = useState<ResultsTab>("results");

  // Code editor & submission state
  const [selectedLanguage, setSelectedLanguage] = useState<LanguageId>("cpp");
  const [codes, setCodes] = useState<Record<LanguageId, string>>(() => ({ ...INITIAL_TEMPLATES }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWaitingForJudge, setIsWaitingForJudge] = useState(false);
  const [serverTimeoutError, setServerTimeoutError] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<SubmissionHistoryItem | null>(null);
  const [submissionHistory, setSubmissionHistory] = useState<SubmissionHistoryItem[]>([]);
  const submitTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!isSubmitting) return;
    const timeout = setTimeout(() => setIsWaitingForJudge(true), 4000);
    return () => clearTimeout(timeout);
  }, [isSubmitting]);

  const currentCode = codes[selectedLanguage];
  const isCodeEmpty = currentCode.trim().length === 0;
  const isSubmitDisabled = timesUp || isCodeEmpty || isSubmitting;

  // Update current language's code without affecting other languages.
  const handleCodeChange = (newCode: string) => {
    setCodes((prev) => ({
      ...prev,
      [selectedLanguage]: newCode,
    }));
  };

  // Submit code to server over socket.
  const handleSubmit = () => {
    if (isSubmitDisabled) return;
    setIsSubmitting(true);
    setIsWaitingForJudge(false);
    setServerTimeoutError(null);

    socket.emit("submit-code", {
      language: selectedLanguage,
      code: currentCode,
    });

    if (submitTimeoutRef.current) {
      clearTimeout(submitTimeoutRef.current);
    }

    // Safety timeout: stop spinner if server doesn't respond within 45s.
    submitTimeoutRef.current = setTimeout(() => {
      setIsSubmitting(false);
      setServerTimeoutError("No response from the server. Try again.");
    }, 45000);
  };

  // Listen for socket events related to submissions.
  useEffect(() => {
    const onSubmissionResult = (data: SubmissionResult) => {
      setIsSubmitting(false);
      setServerTimeoutError(null);
      if (submitTimeoutRef.current) {
        clearTimeout(submitTimeoutRef.current);
        submitTimeoutRef.current = null;
      }

      const now = new Date();
      const timeString = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });

      const newItem: SubmissionHistoryItem = {
        id: `${Date.now()}-${Math.random()}`,
        status: data.status,
        passedTests: Number(data.passedTests) || 0,
        totalTests: Number(data.totalTests) || 0,
        message: data.message,
        timestamp: timeString,
      };

      setLatestResult(newItem);
      setSubmissionHistory((prev) => [newItem, ...prev]);
      setResultsTab("results");
    };

    const onRoomError = () => {
      // Stop the spinner if room error occurs while waiting.
      setIsSubmitting(false);
      if (submitTimeoutRef.current) {
        clearTimeout(submitTimeoutRef.current);
        submitTimeoutRef.current = null;
      }
    };

    socket.on("submission-result", onSubmissionResult);
    socket.on("room-error", onRoomError);

    return () => {
      socket.off("submission-result", onSubmissionResult);
      socket.off("room-error", onRoomError);
      if (submitTimeoutRef.current) {
        clearTimeout(submitTimeoutRef.current);
        submitTimeoutRef.current = null;
      }
    };
  }, []);

  // ─────────────────────────────────────────────────────────────────────
  return (
    // Full-page column; fixed viewport height on desktop with internal scrolling,
    // natural height on mobile browsers.
    <div className="flex flex-col min-h-[100dvh] lg:h-[100dvh] lg:max-h-[100dvh] lg:overflow-hidden bg-background">

      {/* ════════════════════════════════════════════════════════════════
          ARENA HEADER — sticky so the clock is always visible on scroll.
          ════════════════════════════════════════════════════════════════ */}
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
            className={`${pressStart2P.className} text-[11px] leading-none text-foreground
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

        {/* Center — countdown with clock icon */}
        <div className="flex flex-col items-center shrink-0 relative z-10">
          <div className="flex items-center gap-1.5">
            <Timer
              className="size-4 shrink-0"
              style={{ color: timerColor }}
              aria-hidden="true"
            />
            <span
              className="font-mono text-2xl font-bold tabular-nums leading-none tracking-tight"
              style={{ color: timerColor }}
            >
              {timesUp ? "Time's up" : formatTime(remainingSec)}
            </span>
          </div>
          {!timesUp && (
            <span className="text-xs text-muted-foreground leading-none mt-1">
              Time Left
            </span>
          )}
        </div>

        {/* Right — connection status + leave button */}
        <div className="flex items-center gap-2 shrink-0 relative z-10">
          {statusPill}
          <Button
            variant="outline"
            onClick={onLeave}
            aria-label="Leave match"
            className="cursor-pointer min-h-[44px] sm:min-h-0"
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline text-xs font-semibold">
              Leave Match
            </span>
          </Button>
        </div>
      </header>

      {opponentDisconnectDeadline !== null && (
        <div role="status" aria-live="polite" className="flex items-center gap-2 border-b border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning shrink-0">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span>
            {opponentSeconds > 0
              ? `Opponent disconnected. They have ${opponentSeconds} seconds to come back.`
              : "Opponent disconnected. Waiting for the match result."}
          </span>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════
          PLAYERS BAR — slanted panels clustered closely around the center VS
          ════════════════════════════════════════════════════════════════ */}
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
                <span className="text-[11px] sm:text-xs text-muted-foreground leading-none">
                  You
                </span>
                <span className="font-bold text-xs sm:text-sm text-foreground truncate leading-tight mt-0.5">
                  {myUsername || "You"}
                </span>
                <div className="flex items-center gap-1.5 font-mono text-[11px] sm:text-xs leading-none mt-1">
                  {myRating !== undefined && (
                    <>
                      <span className="text-foreground font-medium">{myRating}</span>
                      <span className="text-muted-foreground/60">·</span>
                    </>
                  )}
                  <span className="text-success font-medium">{myWins}W</span>
                  <span className="text-muted-foreground/60">·</span>
                  <span className="text-destructive font-medium">{myLosses}L</span>
                </div>
              </div>
            </div>
          </div>

          {/* ── VS Center badge (bigger) ── */}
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

            {/* Content: Opponent label + Name + Avatar */}
            <div className="relative z-10 flex items-center justify-end gap-2 sm:gap-3 pl-5 sm:pl-6 pr-2 sm:pr-3.5 min-w-0">
              <div className="flex flex-col items-end min-w-0 justify-center">
                <span className="text-[11px] sm:text-xs text-muted-foreground leading-none">
                  Opponent
                </span>
                <span className="font-bold text-xs sm:text-sm text-foreground truncate leading-tight mt-0.5">
                  {opponentUsername || "Opponent"}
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
                {initials(opponentUsername)}
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════
          MAIN CONTENT — two equal-height columns on desktop (lg+),
          vertically stacked on mobile.
          ════════════════════════════════════════════════════════════════ */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 min-w-0 lg:overflow-hidden">

        {/* ── LEFT COLUMN: problem card ─────────────────────────────── */}
        <section className="flex flex-col lg:w-[45%] xl:w-[42%] min-w-0 min-h-0 lg:h-full">
          <div
            className="flex flex-col h-full rounded-xl border border-border bg-card
                       shadow-xs overflow-hidden"
          >
            {/* Tab bar */}
            <div className="shrink-0 flex border-b border-border">
              {(
                [
                  { id: "problem" as ProblemTab, label: "Problem", Icon: FileText },
                  { id: "samples" as ProblemTab, label: "Sample Tests", Icon: FlaskConical },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setProblemTab(id)}
                  className={[
                    "relative flex items-center gap-2 px-4 min-h-[44px] font-mono text-xs",
                    "font-medium transition-colors focus:outline-none focus-visible:ring-2",
                    "focus-visible:ring-ring cursor-pointer select-none",
                    problemTab === id
                      ? "text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground/80",
                  ].join(" ")}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  {label}
                  {/* Active underline indicator */}
                  {problemTab === id && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-primary"
                    />
                  )}
                </button>
              ))}
            </div>

            {/* Tab content — scrollable inside the card */}
            <div className="flex-1 min-h-0 overflow-y-auto p-5">

              {/* Problem tab with markdown renderer */}
              {problemTab === "problem" && (
                <div className="flex flex-col gap-3">
                  <h2 className="font-semibold text-xl text-foreground leading-snug">
                    {problem.title}
                  </h2>
                  <MarkdownRenderer content={problem.description} />
                </div>
              )}

              {/* Sample tests tab with Example 1 header bars */}
              {problemTab === "samples" && (
                <div className="flex flex-col gap-4">
                  {problem.samples.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No sample tests available.
                    </p>
                  ) : (
                    problem.samples.map((sample, i) => (
                      <div
                        key={i}
                        className="flex flex-col rounded-lg border border-border bg-card/60 overflow-hidden shadow-xs"
                      >
                        {/* Header bar: "Example 1" */}
                        <div className="flex items-center gap-2 px-3.5 py-2 bg-muted/50 border-b border-border">
                          <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                          <span className="font-mono text-xs font-semibold text-foreground">
                            Example {i + 1}
                          </span>
                        </div>

                        {/* Input & Output */}
                        <div className="p-3.5 flex flex-col gap-3">
                          <div className="flex flex-col gap-1">
                            <span className="font-mono text-xs text-muted-foreground font-medium">
                              Input
                            </span>
                            <pre className="font-mono text-xs bg-muted/60 rounded-md p-2.5 overflow-x-auto text-foreground border border-border/40 whitespace-pre">
                              {sample.input}
                            </pre>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="font-mono text-xs text-muted-foreground font-medium">
                              Expected Output
                            </span>
                            <pre className="font-mono text-xs bg-muted/60 rounded-md p-2.5 overflow-x-auto text-foreground border border-border/40 whitespace-pre">
                              {sample.expectedOutput}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── RIGHT COLUMN: editor + results (ends at equal bottom line) ── */}
        <section className="flex flex-col gap-3 flex-1 min-w-0 min-h-0 lg:h-full">

          {/* ── Editor card (takes most of the height) ── */}
          <div
            className="flex flex-col lg:flex-[3] min-h-0 rounded-xl border border-border bg-card
                       shadow-xs overflow-hidden"
          >
            {/* Language tab bar + Submit button */}
            <div className="shrink-0 flex items-center border-b border-border">
              {/* Language tabs */}
              <div className="flex overflow-x-auto min-w-0 flex-1 scrollbar-none">
                {LANGUAGES.map(({ id, label, Icon }) => {
                  const isActive = id === selectedLanguage;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedLanguage(id)}
                      className={[
                        "relative flex items-center gap-1.5 px-3.5 min-h-[44px] font-mono text-xs font-medium whitespace-nowrap cursor-pointer select-none transition-colors",
                        isActive
                          ? "text-foreground font-semibold bg-muted/40"
                          : "text-muted-foreground hover:text-foreground/80",
                      ].join(" ")}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      {label}
                      {/* Active indicator */}
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-primary"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Character counter (shown only when >= 90% of limit) */}
              {currentCode.length >= 18000 && (
                <div className="px-2 shrink-0">
                  <span
                    className={[
                      "font-mono text-[11px] tabular-nums select-none px-2 py-0.5 rounded border",
                      currentCode.length >= 20000
                        ? "text-destructive border-destructive/40 bg-destructive/10 font-bold"
                        : "text-warning border-warning/40 bg-warning/10 font-medium",
                    ].join(" ")}
                    title={`Character limit: ${currentCode.length.toLocaleString()} of 20,000`}
                  >
                    {currentCode.length.toLocaleString()} / 20,000
                  </span>
                </div>
              )}

              {/* Vertical divider */}
              <span
                aria-hidden="true"
                className="h-5 w-px bg-border opacity-60 mx-1 shrink-0"
              />

              {/* Submit button */}
              <div className="px-2.5 shrink-0">
                <Button
                  type="button"
                  disabled={isSubmitDisabled}
                  onClick={handleSubmit}
                  className={[
                    "h-8 px-3.5 gap-1.5 font-semibold text-xs bg-primary text-primary-foreground shadow-xs shrink-0 transition-opacity",
                    isSubmitDisabled
                      ? "opacity-50 cursor-not-allowed"
                      : "cursor-pointer hover:bg-primary/90",
                  ].join(" ")}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                      <span>{isWaitingForJudge ? "Waiting for the judge…" : "Submitting…"}</span>
                    </>
                  ) : (
                    <>
                      <Play className="size-3.5 shrink-0 fill-current" aria-hidden="true" />
                      <span>Submit</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Real CodeMirror Editor */}
            <div className="flex-1 min-h-[250px] lg:min-h-0 overflow-hidden bg-background relative flex">
              <CodeEditor
                language={selectedLanguage}
                value={currentCode}
                onChange={handleCodeChange}
                maxCharacters={20000}
                readOnly={timesUp}
              />
            </div>
          </div>

          {/* ── Results card (takes the rest) ── */}
          <div
            className="flex flex-col lg:flex-1 min-h-0 rounded-xl border border-border bg-card
                       shadow-xs overflow-hidden"
          >
            {/* Results tab bar */}
            <div className="shrink-0 flex border-b border-border">
              {(
                [
                  { id: "results" as ResultsTab, label: "Results", Icon: FlaskConical },
                  { id: "console" as ResultsTab, label: "Console", Icon: Terminal },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setResultsTab(id)}
                  className={[
                    "relative flex items-center gap-2 px-4 min-h-[44px] font-mono text-xs",
                    "font-medium transition-colors focus:outline-none focus-visible:ring-2",
                    "focus-visible:ring-ring cursor-pointer select-none",
                    resultsTab === id
                      ? "text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground/80",
                  ].join(" ")}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  {label}
                  {resultsTab === id && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-primary"
                    />
                  )}
                </button>
              ))}
            </div>

            {/* Results Tab Content */}
            {resultsTab === "results" && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3">
                {/* 45-second safety timeout message */}
                {serverTimeoutError && (
                  <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive flex items-center gap-2">
                    <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                    <span className="font-medium">{serverTimeoutError}</span>
                  </div>
                )}

                {/* Latest Submission Result */}
                {latestResult ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between pb-2 border-b border-border/60">
                      <div className="flex items-center gap-2">
                        {latestResult.status.toLowerCase() === "accepted" ? (
                          <span className="font-bold text-base text-success">
                            Accepted
                          </span>
                        ) : (
                          <span className={`font-bold text-base ${getStatusColorClass(latestResult.status)}`}>
                            {formatStatusTitle(latestResult.status)}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          · {latestResult.passedTests} of {latestResult.totalTests} tests passed
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {latestResult.timestamp}
                      </span>
                    </div>

                    {/* Compile error message */}
                    {latestResult.status.toLowerCase() === "compile_error" && latestResult.message && (
                      <div className="flex flex-col gap-1.5">
                        <span className="font-mono text-xs font-medium text-muted-foreground">
                          Compiler Output
                        </span>
                        <div className="rounded-lg border border-border bg-muted/50 p-3 max-h-36 overflow-auto">
                          <pre className="font-mono text-xs text-foreground whitespace-pre-wrap break-words leading-relaxed">
                            {latestResult.message}
                          </pre>
                        </div>
                      </div>
                    )}

                    {/* Submission History */}
                    {submissionHistory.length > 0 && (
                      <div className="flex flex-col gap-1.5 mt-1">
                        <span className="font-mono text-xs font-medium text-muted-foreground">
                          Match Submissions ({submissionHistory.length})
                        </span>
                        <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card/60 overflow-hidden">
                          {submissionHistory.map((sub) => {
                            const isAcc = sub.status.toLowerCase() === "accepted";
                            const color = isAcc
                              ? "text-success"
                              : getStatusColorClass(sub.status);
                            return (
                              <div
                                key={sub.id}
                                className="flex items-center justify-between px-3 py-2 text-xs font-mono"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[11px] text-muted-foreground tabular-nums">
                                    {sub.timestamp}
                                  </span>
                                  <span className={`font-semibold ${color}`}>
                                    {formatStatusTitle(sub.status)}
                                  </span>
                                </div>
                                <span className="text-muted-foreground tabular-nums">
                                  {sub.passedTests}/{sub.totalTests}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : !serverTimeoutError ? (
                  <div className="flex-1 min-h-[80px] flex items-center justify-center">
                    <p className="text-sm text-muted-foreground text-center">
                      Submit your code to see results here.
                    </p>
                  </div>
                ) : null}
              </div>
            )}

            {/* Console tab */}
            {resultsTab === "console" && (
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 sm:py-4 flex items-center justify-center">
                <p className="text-sm text-muted-foreground text-center">
                  Console output is not available yet.
                </p>
              </div>
            )}
          </div>

        </section>
      </main>
    </div>
  );
}
