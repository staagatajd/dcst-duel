import type {
  ResultText,
  SubmissionLanguage,
  SubmissionStatus,
  SubmissionVerdict,
  TestFailure,
  TestResult,
} from "./submission-result";

// The real judge: sends the player's code to Judge0 (on our Azure VM).

// One test: what goes in, and what should come out.
export interface JudgeTest {
  input: string;
  expectedOutput: string;
  isSample: boolean;
}

export interface JudgeResult extends SubmissionVerdict {
  tests: TestResult[];
  compileError?: ResultText;
}

// Judge0 language ids. Checked against our own Judge0 (GET /languages).
const LANGUAGE_IDS: Record<SubmissionLanguage, number> = {
  c: 50, // C (GCC 9.2.0)
  cpp: 54, // C++ (GCC 9.2.0)
  java: 62, // Java (OpenJDK 13.0.1)
  python: 71, // Python (3.8.1)
};

// Settings from server/.env. The token is a secret: never log it.
const judge0Url = process.env.JUDGE0_URL;
const judge0Header = process.env.JUDGE0_AUTH_HEADER;
const judge0Token = process.env.JUDGE0_AUTH_TOKEN;

// Stop at startup if a setting is missing, instead of failing mid-match.
if (!judge0Url || !judge0Header || !judge0Token) {
  throw new Error(
    "Missing JUDGE0_URL, JUDGE0_AUTH_HEADER or JUDGE0_AUTH_TOKEN in server/.env"
  );
}

// After the check above these cannot be undefined. TypeScript needs this
// copy to know it (inside functions it forgets the check).
const baseUrl: string = judge0Url;
const authHeader: string = judge0Header;
const authToken: string = judge0Token;

const maxConcurrent = Number(process.env.JUDGE_MAX_CONCURRENT ?? "2");
if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent <= 0) {
  throw new Error("JUDGE_MAX_CONCURRENT must be a positive integer");
}

export class JudgeBusyError extends Error {
  constructor() {
    super("The judge is busy. Try again in a few seconds.");
    this.name = "JudgeBusyError";
  }
}

interface JudgeWaiter {
  resolve: () => void;
  reject: (error: JudgeBusyError) => void;
  timer: ReturnType<typeof setTimeout>;
  deadline: number;
}

let activeSubmissions = 0;
const judgeQueue: JudgeWaiter[] = [];

function acquireJudgeSlot(): Promise<void> {
  if (activeSubmissions < maxConcurrent) {
    activeSubmissions++;
    return Promise.resolve();
  }
  if (judgeQueue.length >= 10) {
    return Promise.reject(new JudgeBusyError());
  }

  return new Promise<void>((resolve, reject) => {
    const waiter: JudgeWaiter = {
      resolve,
      reject,
      deadline: Date.now() + 20_000,
      timer: setTimeout(() => {
        const index = judgeQueue.indexOf(waiter);
        if (index !== -1) {
          judgeQueue.splice(index, 1);
          reject(new JudgeBusyError());
        }
      }, 20_000),
    };
    judgeQueue.push(waiter);
  });
}

function releaseJudgeSlot(): void {
  // Transfer the slot directly to the oldest waiter, without allowing a bypass.
  let waiter: JudgeWaiter | undefined;
  while ((waiter = judgeQueue.shift())) {
    clearTimeout(waiter.timer);
    if (Date.now() >= waiter.deadline) {
      waiter.reject(new JudgeBusyError());
      continue;
    }
    waiter.resolve();
    return;
  }
  activeSubmissions--;
}

function toBase64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

function fromBase64(text: string | null | undefined): string {
  if (!text) return "";
  return Buffer.from(text, "base64").toString("utf8");
}

// The parts of Judge0's answer that we use.
interface Judge0Answer {
  status: { id: number; description?: string };
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  message?: string | null;
}

const FAILURE_LABELS: Record<Exclude<SubmissionStatus, "accepted" | "compile_error">, TestFailure> = {
  wrong_answer: "Wrong answer",
  runtime_error: "Runtime error",
  time_limit: "Time limit exceeded",
  memory_limit: "Memory limit exceeded",
};

// Judge0 status ids -> our statuses.
function mapStatus({ status: { id, description }, message }: Judge0Answer): SubmissionStatus {
  if (id === 3) return "accepted";
  if (id === 4) return "wrong_answer";
  if (id === 5) return "time_limit";
  if (id === 6) return "compile_error";
  // Stock Judge0 CE can report memory failures as runtime errors. Use the
  // distinct verdict only when the judge or sandbox explicitly identifies it.
  if (/^memory limit exceeded\.?$/i.test(description?.trim() ?? "") ||
      ((id >= 7 && id <= 12) && /^memory limit exceeded\.?$/i.test(fromBase64(message).trim()))) {
    return "memory_limit";
  }
  if (id >= 7 && id <= 12) return "runtime_error"; // crashes
  if (id === 14) return "runtime_error";
  // 1 and 2 (still running), 13 (Judge0 internal error), anything else:
  // not the player's fault, so we throw.
  throw new Error(`Unexpected Judge0 status ${id}`);
}

function preview(text: string): ResultText {
  const truncated = text.length > 2_000;
  return {
    text: truncated ? text.slice(0, 2_000).replace(/[\uD800-\uDBFF]$/, "") : text,
    truncated,
  };
}

// Build client-safe results from explicit fields. A hidden program can copy
// stdin into any of its output channels, so never decode those channels.
function publicTestResult(test: JudgeTest, status: SubmissionStatus, answer?: Judge0Answer): TestResult {
  const passed = status === "accepted";
  const failure = status === "accepted" || status === "compile_error" ? undefined : FAILURE_LABELS[status];
  if (test.isSample !== true) return { kind: "hidden", passed, failure };

  const stderr = fromBase64(answer?.stderr);
  const runtimeMessage = status === "runtime_error"
    ? fromBase64(answer?.message) || (!stderr ? answer?.status.description : undefined)
    : undefined;
  return {
    kind: "sample",
    passed,
    failure,
    input: preview(test.input),
    expectedOutput: preview(test.expectedOutput),
    stdout: preview(fromBase64(answer?.stdout)),
    stderr: stderr ? preview(stderr) : undefined,
    runtimeMessage: runtimeMessage ? preview(runtimeMessage) : undefined,
  };
}

// Send ONE test to Judge0 and wait for its answer.
async function runOneTest(
  language: SubmissionLanguage,
  sourceCode: string,
  test: JudgeTest,
  timeLimitMs: number
): Promise<Judge0Answer> {
  const fields = test.isSample === true ? "status,stdout,stderr,compile_output,message" : "status,message";
  const response = await fetch(
    `${baseUrl}/submissions?base64_encoded=true&wait=true&fields=${fields}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [authHeader]: authToken,
      },
      body: JSON.stringify({
        language_id: LANGUAGE_IDS[language],
        source_code: toBase64(sourceCode),
        stdin: toBase64(test.input),
        expected_output: toBase64(test.expectedOutput),
        cpu_time_limit: timeLimitMs / 1000, // Judge0 wants seconds
      }),
      signal: AbortSignal.timeout(30_000), // give up after 30 seconds
    }
  );

  if (!response.ok) {
    // Do not put the response body in the error: keep errors short and safe.
    throw new Error(`Judge0 answered with HTTP ${response.status}`);
  }

  return (await response.json()) as Judge0Answer;
}

// Judge a submission against all tests, one at a time.
export async function judgeSubmission(
  language: SubmissionLanguage,
  sourceCode: string,
  tests: JudgeTest[],
  timeLimitMs: number
): Promise<JudgeResult> {
  await acquireJudgeSlot();
  try {
    return await runSubmission(language, sourceCode, tests, timeLimitMs);
  } finally {
    releaseJudgeSlot();
  }
}

async function runSubmission(
  language: SubmissionLanguage,
  sourceCode: string,
  tests: JudgeTest[],
  timeLimitMs: number
): Promise<JudgeResult> {
  const totalTests = tests.length;
  if (totalTests === 0) {
    throw new Error("This problem has no tests");
  }

  let passedTests = 0;
  let firstFailure: { index: number; status: SubmissionStatus } | undefined;
  const results: TestResult[] = [];
  const sampleIndex = tests.findIndex((test) => test.isSample === true);
  const indices = tests.map((_, index) => index).filter((index) => index !== sampleIndex);
  // Compile on a public sample first so any compiler text comes from a sample.
  // Keep the original test order for overall verdict precedence and display.
  if (sampleIndex !== -1) indices.unshift(sampleIndex);

  for (const index of indices) {
    const test = tests[index];
    const answer = await runOneTest(language, sourceCode, test, timeLimitMs);
    const status = mapStatus(answer);

    // A compile error fails every test the same way, so stop here.
    if (status === "compile_error") {
      return {
        status,
        passedTests: 0,
        totalTests,
        tests: tests.map((test) => publicTestResult(test, status)),
        compileError: preview(
          (test.isSample === true && (fromBase64(answer.compile_output) ||
            fromBase64(answer.stderr) || fromBase64(answer.message))) ||
          "The compiler could not build this submission."
        ),
      };
    }

    results[index] = publicTestResult(test, status, answer);
    if (status === "accepted") {
      passedTests += 1;
    } else if (!firstFailure || index < firstFailure.index) {
      firstFailure = { index, status };
    }
  }

  return { status: firstFailure?.status ?? "accepted", passedTests, totalTests, tests: results };
}
