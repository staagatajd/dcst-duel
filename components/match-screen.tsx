"use client";

import { useEffect, useState } from "react";
import {
  Timer,
  LogOut,
  Code2,
  FileText,
  Terminal,
  FlaskConical,
  Play,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { pressStart2P } from "@/lib/fonts";

// Shape of what the server sends in "match-starting".
export interface MatchData {
  roomCode: string;
  problem: {
    title: string;
    description: string;
    samples: { input: string; expectedOutput: string }[];
  };
  endsAt: number;    // server clock ms when the match ends
  serverNow: number; // server clock ms when the event was sent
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

// ── Language tab list ─────────────────────────────────────────────────────
const LANGUAGES = [
  { id: "c",    label: "C",      Icon: Code2 },
  { id: "cpp",  label: "C++",    Icon: Code2 },
  { id: "java", label: "Java",   Icon: FileText },
  { id: "py",   label: "Python", Icon: FlaskConical },
] as const;

// ── Problem tab list ──────────────────────────────────────────────────────
type ProblemTab = "problem" | "samples";

// ── Results tab list ──────────────────────────────────────────────────────
type ResultsTab = "results" | "console";

// ── Small diagonal-stripe background used in the players bar ─────────────
// Pure CSS via inline style — no hardcoded colors; uses CSS vars.
const stripeStyle = (dir: "left" | "right"): React.CSSProperties => ({
  background: `repeating-linear-gradient(
    ${dir === "left" ? "135deg" : "45deg"},
    color-mix(in oklch, var(--primary) 6%, transparent) 0px,
    color-mix(in oklch, var(--primary) 6%, transparent) 1px,
    transparent 1px,
    transparent 10px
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
  opponentUsername: string;
  // Connection status pill — rendered inside our arena header.
  statusPill: React.ReactNode;
}

export function MatchScreen({
  matchData,
  onLeave,
  myUsername,
  myWins,
  myLosses,
  opponentUsername,
  statusPill,
}: MatchScreenProps) {
  const { problem, endsAt, serverNow } = matchData;

  // ── Clock (unchanged logic) ───────────────────────────────────────────
  // clockOffset keeps our local clock in sync with the server's clock.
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

  // Timer color — warning under 60 s, destructive under 10 s.
  let timerColor = "var(--foreground)";
  if (remainingSec < 10) timerColor = "var(--destructive)";
  else if (remainingSec < 60) timerColor = "var(--warning)";

  // ── Local UI state ────────────────────────────────────────────────────
  const [problemTab, setProblemTab] = useState<ProblemTab>("problem");
  const [resultsTab, setResultsTab] = useState<ResultsTab>("results");

  // ─────────────────────────────────────────────────────────────────────
  return (
    // Full-page column; min-height uses dvh so mobile browser bars don't
    // clip content.
    <div className="flex flex-col min-h-[100dvh] bg-background">

      {/* ════════════════════════════════════════════════════════════════
          ARENA HEADER — sticky so the clock is always visible on scroll.
          ════════════════════════════════════════════════════════════════ */}
      <header
        className="sticky top-0 z-30 flex items-center justify-between gap-3 px-4 h-14
                   bg-card border-b border-border shadow-sm"
        style={{
          // Subtle diagonal stripe over the header background.
          backgroundImage: `repeating-linear-gradient(
            135deg,
            color-mix(in oklch, var(--primary) 4%, transparent) 0px,
            color-mix(in oklch, var(--primary) 4%, transparent) 1px,
            transparent 1px,
            transparent 14px
          )`,
        }}
      >
        {/* Left — logo + arena label */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <span
            className={`${pressStart2P.className} text-[11px] leading-none text-foreground
                        tracking-tight select-none whitespace-nowrap`}
          >
            DCST Duel
          </span>
          {/* Divider — hidden on small phones */}
          <span
            aria-hidden="true"
            className="hidden sm:inline-block h-4 w-px bg-border opacity-60"
          />
          {/* "1v1 Coding Arena" — hidden on phones to save space */}
          <span className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap">
            1v1 Coding Arena
          </span>
        </div>

        {/* Center — countdown */}
        <div className="flex flex-col items-center gap-0.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <Timer
              className="size-4 shrink-0"
              style={{ color: timerColor }}
              aria-hidden="true"
            />
            <span
              className="font-mono text-2xl font-bold tabular-nums leading-none"
              style={{ color: timerColor }}
            >
              {timesUp ? "Time's up" : formatTime(remainingSec)}
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground leading-none">
            Time left
          </span>
        </div>

        {/* Right — connection status + leave button */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Status pill passed in from LobbyUI — unchanged */}
          {statusPill}

          {/* Leave match — icon-only on phones, icon+text on sm+ */}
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

      {/* ════════════════════════════════════════════════════════════════
          PLAYERS BAR
          ════════════════════════════════════════════════════════════════ */}
      <div
        className="flex items-stretch min-h-[72px] border-b border-border overflow-hidden"
        style={{
          background: `linear-gradient(
            to bottom,
            color-mix(in oklch, var(--card) 90%, var(--background)),
            var(--card)
          )`,
        }}
      >
        {/* ── Me (left) ── */}
        <div
          className="flex-1 flex items-center gap-3 px-4 py-3 min-w-0 relative"
          style={stripeStyle("left")}
        >
          {/* Avatar — round, primary tinted */}
          <div
            className="size-10 sm:size-11 rounded-full flex items-center justify-center
                       font-mono font-bold text-sm shrink-0 border border-primary/40
                       text-primary-foreground select-none"
            style={{
              background:
                "linear-gradient(135deg, var(--primary), color-mix(in oklch, var(--primary) 70%, var(--card)))",
            }}
            aria-hidden="true"
          >
            {initials(myUsername)}
          </div>

          <div className="flex flex-col gap-0.5 min-w-0">
            {/* "You" label */}
            <span className="text-xs text-muted-foreground leading-none">
              You
            </span>
            {/* Username — truncated on small screens */}
            <span className="font-semibold text-sm text-foreground truncate leading-snug">
              {myUsername}
            </span>
            {/* Wins / losses — my side only */}
            <span className="text-xs font-mono leading-none mt-0.5">
              <span className="text-success">{myWins}W</span>
              <span className="text-muted-foreground mx-1">·</span>
              <span className="text-destructive">{myLosses}L</span>
            </span>
          </div>

          {/* Slanted right edge — a thin angled divider toward center.
              Hidden on phones where both panels would be too narrow. */}
          <div
            aria-hidden="true"
            className="hidden sm:block absolute right-0 top-0 bottom-0 w-8"
            style={{
              background:
                "linear-gradient(to bottom right, transparent 49%, var(--border) 50%, var(--background) 51%)",
            }}
          />
        </div>

        {/* ── VS center badge ── */}
        <div className="flex items-center justify-center px-4 sm:px-6 shrink-0 z-10">
          <span
            className={`${pressStart2P.className} text-base sm:text-lg leading-none text-muted-foreground select-none`}
          >
            VS
          </span>
        </div>

        {/* ── Opponent (right) ── */}
        <div
          className="flex-1 flex items-center justify-end gap-3 px-4 py-3 min-w-0 relative"
          style={stripeStyle("right")}
        >
          {/* Slanted left edge toward center */}
          <div
            aria-hidden="true"
            className="hidden sm:block absolute left-0 top-0 bottom-0 w-8"
            style={{
              background:
                "linear-gradient(to bottom left, transparent 49%, var(--border) 50%, var(--background) 51%)",
            }}
          />

          <div className="flex flex-col items-end gap-0.5 min-w-0">
            <span className="text-xs text-muted-foreground leading-none">
              Opponent
            </span>
            <span className="font-semibold text-sm text-foreground truncate leading-snug">
              {opponentUsername}
            </span>
            {/* No stats shown for the opponent */}
          </div>

          {/* Avatar — round, destructive tinted */}
          <div
            className="size-10 sm:size-11 rounded-full flex items-center justify-center
                       font-mono font-bold text-sm shrink-0 border border-destructive/40
                       text-foreground select-none"
            style={{
              background:
                "linear-gradient(135deg, color-mix(in oklch, var(--destructive) 60%, var(--card)), color-mix(in oklch, var(--destructive) 35%, var(--card)))",
            }}
            aria-hidden="true"
          >
            {initials(opponentUsername)}
          </div>
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════
          MAIN CONTENT — two columns on lg+, single column below.
          ════════════════════════════════════════════════════════════════ */}
      <main className="flex-1 flex flex-col lg:flex-row gap-3 p-3 min-w-0 overflow-hidden">

        {/* ── LEFT COLUMN: problem card ─────────────────────────────── */}
        <section className="flex flex-col lg:w-[45%] xl:w-[42%] min-w-0">
          <div
            className="flex flex-col flex-1 rounded-xl border border-border bg-card
                       shadow-sm overflow-hidden"
          >
            {/* Tab bar */}
            <div className="flex border-b border-border">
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
                    "relative flex items-center gap-2 px-4 min-h-[44px] font-mono text-sm",
                    "font-medium transition-colors focus:outline-none focus-visible:ring-2",
                    "focus-visible:ring-ring cursor-pointer",
                    problemTab === id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground/80",
                  ].join(" ")}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  {label}
                  {/* Active underline */}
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
            <div className="flex-1 overflow-y-auto p-5">

              {/* Problem tab */}
              {problemTab === "problem" && (
                <div className="flex flex-col gap-3">
                  <h2 className="font-semibold text-xl text-foreground leading-snug">
                    {problem.title}
                  </h2>
                  {/* Description — whitespace-pre-wrap preserved as required */}
                  <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">
                    {problem.description}
                  </p>
                </div>
              )}

              {/* Sample tests tab */}
              {problemTab === "samples" && (
                <div className="flex flex-col gap-5">
                  {problem.samples.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No sample tests available.
                    </p>
                  ) : (
                    problem.samples.map((sample, i) => (
                      <div key={i} className="flex flex-col gap-2">
                        {/* Sample label */}
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          Sample {i + 1}
                        </p>
                        {/* Two columns on sm+; stacked on phones */}
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">Input</span>
                            {/* overflow-x-auto so long lines scroll sideways
                                inside the box — page never scrolls sideways. */}
                            <pre
                              className="font-mono text-xs bg-muted rounded-md p-3
                                         overflow-x-auto text-foreground whitespace-pre"
                            >
                              {sample.input}
                            </pre>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">
                              Expected output
                            </span>
                            <pre
                              className="font-mono text-xs bg-muted rounded-md p-3
                                         overflow-x-auto text-foreground whitespace-pre"
                            >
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

        {/* ── RIGHT COLUMN: editor + results ───────────────────────── */}
        <section className="flex flex-col gap-3 flex-1 min-w-0">

          {/* ── Editor card ── */}
          <div
            className="flex flex-col rounded-xl border border-border bg-card
                       shadow-sm overflow-hidden"
          >
            {/* Language tab bar + Submit button — scrollable tab row */}
            <div className="flex items-center border-b border-border">
              {/* Language tabs — scroll sideways on small screens */}
              <div className="flex overflow-x-auto min-w-0 flex-1 scrollbar-none">
                {LANGUAGES.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    disabled
                    title="Coming soon"
                    className={[
                      "flex items-center gap-1.5 px-3 min-h-[44px] font-mono text-sm",
                      "font-medium whitespace-nowrap opacity-50 cursor-not-allowed",
                      "text-muted-foreground",
                    ].join(" ")}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>

              {/* Vertical divider */}
              <span
                aria-hidden="true"
                className="h-5 w-px bg-border opacity-60 mx-1 shrink-0"
              />

              {/* Submit — disabled, with tooltip */}
              <div className="px-2 shrink-0">
                <Button
                  disabled
                  title="Coming soon"
                  className="min-h-[44px] cursor-not-allowed opacity-50 gap-1.5"
                >
                  <Play className="size-3.5 shrink-0" aria-hidden="true" />
                  Submit
                </Button>
              </div>
            </div>

            {/* Editor body — line numbers + placeholder message.
                overflow-x-auto keeps long lines contained. */}
            <div
              className="flex overflow-x-auto bg-background"
              style={{ minHeight: "220px" }}
            >
              {/* Line numbers column */}
              <div
                className="flex flex-col items-end px-3 pt-4 pb-4 select-none shrink-0
                           border-r border-border"
                aria-hidden="true"
              >
                {Array.from({ length: 9 }, (_, i) => (
                  <span
                    key={i}
                    className="font-mono text-xs text-muted-foreground leading-6"
                  >
                    {i + 1}
                  </span>
                ))}
              </div>

              {/* Code area */}
              <div className="flex-1 px-4 pt-4 pb-4 flex items-start">
                <p className="font-mono text-sm text-muted-foreground leading-6">
                  Code editor coming next
                </p>
              </div>
            </div>
          </div>

          {/* ── Results card ── */}
          <div
            className="flex flex-col rounded-xl border border-border bg-card
                       shadow-sm overflow-hidden"
          >
            {/* Results tab bar */}
            <div className="flex border-b border-border">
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
                    "relative flex items-center gap-2 px-4 min-h-[44px] font-mono text-sm",
                    "font-medium transition-colors focus:outline-none focus-visible:ring-2",
                    "focus-visible:ring-ring cursor-pointer",
                    resultsTab === id
                      ? "text-foreground"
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

            {/* Empty state for both tabs */}
            <div className="px-5 py-8 flex items-center justify-center">
              <p className="text-sm text-muted-foreground text-center">
                Submit your code to see results here.
              </p>
            </div>
          </div>

        </section>
      </main>
    </div>
  );
}
