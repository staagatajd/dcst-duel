export type SubmissionLanguage = "c" | "cpp" | "java" | "python";

export type SubmissionStatus =
  | "accepted"
  | "wrong_answer"
  | "compile_error"
  | "runtime_error"
  | "time_limit"
  | "memory_limit";

export type TestFailure =
  | "Wrong answer"
  | "Runtime error"
  | "Time limit exceeded"
  | "Memory limit exceeded";

export interface ResultText {
  text: string;
  truncated: boolean;
}

interface TestOutcome {
  passed: boolean;
  failure?: TestFailure;
}

export interface SampleTestResult extends TestOutcome {
  kind: "sample";
  input: ResultText;
  expectedOutput: ResultText;
  stdout: ResultText;
  stderr?: ResultText;
  runtimeMessage?: ResultText;
}

export type TestResult = SampleTestResult | (TestOutcome & { kind: "hidden" });

export interface SubmissionVerdict {
  status: SubmissionStatus;
  passedTests: number;
  totalTests: number;
}

export interface SubmissionSummary extends SubmissionVerdict {
  roundId: string;
}

export interface SubmissionResult extends SubmissionSummary {
  attempt: number;
  judgedAt: string;
  language: SubmissionLanguage;
  tests: TestResult[];
  message?: string;
  messageTruncated?: boolean;
}
