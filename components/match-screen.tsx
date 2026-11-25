"use client";

import { useEffect, useState, useRef } from "react";
import {
  SquareTerminal,
  LogOut,
  Code2,
  Coffee,
  Braces,
  FileText,
  Terminal,
  FlaskConical,
  SendHorizontal,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { MatchHeader, MatchPlayers } from "@/components/arena-ui";
import { socket } from "@/lib/socket";
import { CodeEditor, type LanguageId } from "@/components/code-editor";
import { LANGUAGE_LABELS, SubmissionResults } from "@/components/submission-results";
import { remainingMatchMs } from "@/lib/match-clock";
import type { SubmissionResult, SubmissionSummary } from "@/server/src/submission-result";

// Shape of what the server sends in "match-starting".
export interface MatchData {
  roomCode: string;
  roundId: string;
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

function ExampleValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="duel-example-value">
      <span>{label}</span>
      <pre>{value}</pre>
    </div>
  );
}

function MarkdownRenderer({ content }: { content: string }) {
  if (!content) return null;
  const paragraphs = content.trim().split(/\n{2,}/);

  return (
    <div className="duel-prose">
      {paragraphs.map((p, i) => {
        // The problem bank uses standalone section headings and labeled examples.
        if (/^(Input|Output|Examples?)$/i.test(p.trim())) {
          return <h3 key={i}>{p.trim()}</h3>;
        }
        const example = /^(Input|Output):[ \t]*([\s\S]*)$/i.exec(p);
        if (example) return <ExampleValue key={i} label={example[1]} value={example[2]} />;
        return <p key={i}>{renderInlineMarkdown(p)}</p>;
      })}
    </div>
  );
}

function MatchTab({ active, onClick, children }: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return <button type="button" className="duel-tab" aria-pressed={active} onClick={onClick}>{children}</button>;
}

// ── Language tab list ─────────────────────────────────────────────────────
const LANGUAGES = [
  { id: "c", Icon: Code2 },
  { id: "cpp", Icon: Code2 },
  { id: "java", Icon: Coffee },
  { id: "python", Icon: Braces },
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

// ── Problem tab list ──────────────────────────────────────────────────────
type ProblemTab = "problem" | "samples";

// ── Results tab list ──────────────────────────────────────────────────────
type ResultsTab = "results" | "console";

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
  const { problem, clientDeadline, roundId } = matchData;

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
  const [submissionHistory, setSubmissionHistory] = useState<SubmissionResult[]>([]);
  const [selectedAttempt, setSelectedAttempt] = useState<number | null>(null);
  const [opponentSummary, setOpponentSummary] = useState<SubmissionSummary | null>(null);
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
      roundId: matchData.roundId,
      roundNumber: matchData.roundNumber,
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
      if (data.roundId !== roundId) return;
      setIsSubmitting(false);
      setServerTimeoutError(null);
      if (submitTimeoutRef.current) {
        clearTimeout(submitTimeoutRef.current);
        submitTimeoutRef.current = null;
      }

      setSubmissionHistory((prev) => [data, ...prev]);
      setSelectedAttempt(null);
      setResultsTab("results");
    };

    const onOpponentSubmissionResult = (data: SubmissionSummary) => {
      if (data.roundId === roundId) setOpponentSummary(data);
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
    socket.on("opponent-submission-result", onOpponentSubmissionResult);
    socket.on("room-error", onRoomError);

    return () => {
      socket.off("submission-result", onSubmissionResult);
      socket.off("opponent-submission-result", onOpponentSubmissionResult);
      socket.off("room-error", onRoomError);
      if (submitTimeoutRef.current) {
        clearTimeout(submitTimeoutRef.current);
        submitTimeoutRef.current = null;
      }
    };
  }, [roundId]);

  // ─────────────────────────────────────────────────────────────────────
  return (
    <div className="duel duel-live">
      <MatchHeader>
        {statusPill}
        <Button variant="outline" onClick={onLeave} aria-label="Leave match" className="duel-leave">
          <LogOut aria-hidden="true" /> Leave match
        </Button>
      </MatchHeader>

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

      <MatchPlayers
        myUsername={myUsername}
        myRating={myRating}
        myWins={myWins}
        myLosses={myLosses}
        opponentUsername={opponentUsername}
        opponentRating={opponentRating}
      >
        <span className="duel-round">Round {matchData.roundNumber}</span>
        <span className="duel-time-label">Time remaining</span>
        <strong className="duel-time" style={{ color: timerColor }}>
          {timesUp ? "Time's up" : formatTime(remainingSec)}
        </strong>
      </MatchPlayers>

      <main className="duel-workspace">
        <section className="duel-panel duel-problem" aria-label="Problem and sample tests">
          <div className="duel-tabs">
            <MatchTab active={problemTab === "problem"} onClick={() => setProblemTab("problem")}>
              <FileText aria-hidden="true" /> Problem
            </MatchTab>
            <MatchTab active={problemTab === "samples"} onClick={() => setProblemTab("samples")}>
              <FlaskConical aria-hidden="true" /> Sample tests
            </MatchTab>
          </div>
          <div className="duel-problem-body app-scrollbar">
            {problemTab === "problem" && (
              <>
                <h2 className="duel-problem-title">{problem.title}</h2>
                <MarkdownRenderer content={problem.description} />
              </>
            )}
            {problemTab === "samples" && (
              <div className="flex flex-col gap-5">
                {problem.samples.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No sample tests available.</p>
                ) : (
                  problem.samples.map((sample, i) => (
                    <section key={i} className="duel-sample">
                      <h3>Example {i + 1}</h3>
                      <div className="duel-example-grid">
                        <ExampleValue label="Input" value={sample.input} />
                        <ExampleValue label="Expected output" value={sample.expectedOutput} />
                      </div>
                    </section>
                  ))
                )}
              </div>
            )}
          </div>
        </section>

        <section className="duel-coding app-scrollbar" aria-label="Solution and submissions">
          <ResizablePanelGroup
            className="duel-split"
            orientation="vertical"
            resizeTargetMinimumSize={{ coarse: 32, fine: 12 }}
          >
            <ResizablePanel id="duel-editor-panel" className="duel-split-panel" minSize="16rem">
              <div className="duel-panel duel-editor">
                <div className="duel-toolbar">
                  <div className="duel-languages">
                    {LANGUAGES.map(({ id, Icon }) => (
                      <MatchTab key={id} active={id === selectedLanguage} onClick={() => setSelectedLanguage(id)}>
                        <Icon aria-hidden="true" /> {LANGUAGE_LABELS[id]}
                      </MatchTab>
                    ))}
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

                  <div className="duel-submit-wrap">
                    <Button type="button" disabled={isSubmitDisabled} onClick={handleSubmit} className="duel-submit">
                      {isSubmitting ? (
                        <>
                          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                          <span>{isWaitingForJudge ? "Waiting for the judge…" : "Submitting…"}</span>
                        </>
                      ) : (
                        <>
                          <SendHorizontal className="size-4 shrink-0" aria-hidden="true" />
                          <span>Submit</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <div className="duel-editor-body">
                  <CodeEditor
                    language={selectedLanguage}
                    value={currentCode}
                    onChange={handleCodeChange}
                    maxCharacters={20000}
                    readOnly={timesUp}
                  />
                </div>
              </div>
            </ResizablePanel>

            <ResizableHandle className="duel-resize-handle" aria-label="Resize editor and results" />

            <ResizablePanel id="duel-results-panel" className="duel-split-panel" defaultSize="36%" minSize="10rem" maxSize="60%">
              <div className="duel-panel duel-results">
                <div className="duel-tabs">
                  <MatchTab active={resultsTab === "results"} onClick={() => setResultsTab("results")}>
                    <SquareTerminal aria-hidden="true" /> Results
                  </MatchTab>
                  <MatchTab active={resultsTab === "console"} onClick={() => setResultsTab("console")}>
                    <Terminal aria-hidden="true" /> Console
                  </MatchTab>
                </div>

                {resultsTab === "results" ? (
                  <SubmissionResults
                    history={submissionHistory}
                    selectedAttempt={selectedAttempt}
                    onSelectAttempt={setSelectedAttempt}
                    opponentSummary={opponentSummary}
                    timeoutError={serverTimeoutError}
                  />
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 sm:py-4 flex items-center justify-center">
                    <p className="text-sm text-muted-foreground text-center">
                      Console output is not available yet.
                    </p>
                  </div>
                )}
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </section>
      </main>
    </div>
  );
}
