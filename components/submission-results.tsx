import { useRef } from "react";
import { AlertCircle, SquareTerminal } from "lucide-react";
import type {
  ResultText,
  SampleTestResult,
  SubmissionLanguage,
  SubmissionResult,
  SubmissionStatus,
  SubmissionSummary,
} from "@/server/src/submission-result";

export const LANGUAGE_LABELS: Record<SubmissionLanguage, string> = {
  c: "C",
  cpp: "C++",
  java: "Java",
  python: "Python",
};

const STATUS_LABELS: Record<SubmissionStatus, string> = {
  accepted: "Accepted",
  wrong_answer: "Wrong answer",
  compile_error: "Compile error",
  runtime_error: "Runtime error",
  time_limit: "Time limit exceeded",
  memory_limit: "Memory limit exceeded",
};

function Verdict({ status }: { status: SubmissionStatus }) {
  const color = status === "accepted" ? "text-success"
    : status === "time_limit" || status === "memory_limit" ? "text-warning"
    : "text-destructive";
  return <span className={`font-semibold ${color}`}>{STATUS_LABELS[status]}</span>;
}

function ResultValue({ label, value, empty = "(empty)" }: {
  label: string;
  value: ResultText;
  empty?: string;
}) {
  return (
    <div className="duel-result-value">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold">{label}</span>
        {value.truncated && <span className="text-muted-foreground">Truncated at 2,000 characters</span>}
      </div>
      <pre>{value.text || empty}</pre>
    </div>
  );
}

function TestOutcome({ passed, failure }: Pick<SampleTestResult, "passed" | "failure">) {
  return (
    <span className="flex flex-wrap gap-x-2">
      <span className={passed ? "font-semibold text-success" : "font-semibold text-destructive"}>
        {passed ? "Pass" : "Fail"}
      </span>
      {failure && <span className="text-muted-foreground">{failure}</span>}
    </span>
  );
}

function AttemptDetails({ submission }: { submission: SubmissionResult }) {
  const samples = submission.tests.filter((test) => test.kind === "sample");
  const hidden = submission.tests.filter((test) => test.kind === "hidden");
  const firstFailure = samples.findIndex((test) => !test.passed);
  const compileError = submission.status === "compile_error";

  return (
    <div className="flex flex-col gap-2">
      {submission.message && (
        <ResultValue label="Compiler output" value={{
          text: submission.message,
          truncated: submission.messageTruncated === true,
        }} />
      )}
      {compileError && <p className="text-xs text-muted-foreground">Compilation failed before the tests could run.</p>}
      <ul className="duel-result-list">
        {samples.map((sample, index) => (
          <li key={index}>
            <details open={!compileError && index === Math.max(firstFailure, 0)}>
              <summary>
                <span>Sample {index + 1}</span>
                <TestOutcome passed={sample.passed} failure={sample.failure} />
              </summary>
              <div className="duel-sample-values">
                <ResultValue label="Input" value={sample.input} />
                <ResultValue label="Expected output" value={sample.expectedOutput} />
                <ResultValue label="Your output" value={sample.stdout} empty={compileError ? "(not run)" : "(no output)"} />
                {sample.stderr && <ResultValue label="Stderr" value={sample.stderr} />}
                {sample.runtimeMessage && <ResultValue label="Runtime error" value={sample.runtimeMessage} />}
              </div>
            </details>
          </li>
        ))}
        {hidden.map((test, index) => (
          <li key={`hidden-${index}`} className="duel-hidden-test">
            <span>Hidden test {index + 1}</span>
            <TestOutcome passed={test.passed} failure={test.failure} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SubmissionResults({ history, selectedAttempt, onSelectAttempt, opponentSummary, timeoutError }: {
  history: SubmissionResult[];
  selectedAttempt: number | null;
  onSelectAttempt: (attempt: number) => void;
  opponentSummary: SubmissionSummary | null;
  timeoutError: string | null;
}) {
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const latest = history[0];
  const selected = history.find((attempt) => attempt.attempt === selectedAttempt) ?? latest;

  return (
    <div className="duel-results-body app-scrollbar">
      {timeoutError && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          {timeoutError}
        </div>
      )}
      {latest && (
        <header role="status" className="border-b border-border/60 pb-2">
          <h2 className="text-xs font-semibold text-muted-foreground">Latest submission</h2>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <Verdict status={latest.status} />
            <span className="text-xs text-muted-foreground">{latest.passedTests} of {latest.totalTests} tests passed</span>
          </div>
        </header>
      )}
      {opponentSummary && (
        <p role="status" className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          Opponent&apos;s latest submission <Verdict status={opponentSummary.status} />
          <span>{opponentSummary.passedTests}/{opponentSummary.totalTests} tests passed</span>
        </p>
      )}
      {selected ? (
        <div className="duel-results-content">
          <section aria-labelledby="duel-attempt-details">
            <h3 id="duel-attempt-details" ref={detailsHeading} tabIndex={-1} className="duel-results-heading">
              Attempt {selected.attempt} test results
            </h3>
            <AttemptDetails key={selected.attempt} submission={selected} />
          </section>
          <section aria-labelledby="duel-submission-history">
            <h3 id="duel-submission-history" className="duel-results-heading">Submission history ({history.length})</h3>
            <ul className="duel-result-list">
              {history.map((attempt) => (
                <li key={attempt.attempt}>
                  <button
                    type="button"
                    className="duel-history-row"
                    aria-pressed={selected.attempt === attempt.attempt}
                    onClick={() => {
                      onSelectAttempt(attempt.attempt);
                      detailsHeading.current?.focus();
                    }}
                  >
                    <span className="font-semibold">Attempt {attempt.attempt}</span>
                    <time dateTime={attempt.judgedAt} className="text-muted-foreground">
                      {new Date(attempt.judgedAt).toLocaleTimeString()}
                    </time>
                    <Verdict status={attempt.status} />
                    <span>{attempt.passedTests}/{attempt.totalTests}</span>
                    <span className="text-muted-foreground">{LANGUAGE_LABELS[attempt.language]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : !timeoutError && (
        <div className="duel-empty">
          <SquareTerminal aria-hidden="true" />
          <div>
            <strong>No submissions yet</strong>
            <p>Submit your solution to see the test results.</p>
          </div>
        </div>
      )}
    </div>
  );
}
