import { Server, Socket } from "socket.io";
import { getRoomByUserId, rooms } from "./rooms";
import { supabaseAdmin } from "./db";
import { endMatch } from "./finish";
import { judgeSubmission, JudgeBusyError, type JudgeResult, type JudgeTest } from "./judge";
import type {
  SubmissionLanguage,
  SubmissionResult,
  SubmissionSummary,
} from "./submission-result";

// In-memory state:
// User IDs currently having a submission judged
const inFlightSubmissions = new Set<string>();

// User ID -> timestamp of their last submission attempt
const lastSubmissionTimes = new Map<string, number>();
const SUBMISSION_COOLDOWN_MS = 3000;
setInterval(() => {
  const cutoff = Date.now() - SUBMISSION_COOLDOWN_MS;
  for (const [userId, timestamp] of lastSubmissionTimes) {
    if (timestamp <= cutoff) lastSubmissionTimes.delete(userId);
  }
}, SUBMISSION_COOLDOWN_MS).unref();

const VALID_LANGUAGES = new Set<SubmissionLanguage>([
  "c",
  "cpp",
  "java",
  "python",
]);

interface SubmissionPayload {
  roundId: string;
  roundNumber: number;
  language: SubmissionLanguage;
  code: string;
}

export function readSubmission(payload: unknown): SubmissionPayload | undefined {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return;
  }

  const { language, code, roundId, roundNumber } = payload as Partial<SubmissionPayload>;
  if (typeof roundId !== "string" || !roundId || roundId.length > 36 ||
      typeof roundNumber !== "number" || !Number.isSafeInteger(roundNumber) || roundNumber < 1) {
    return;
  }

  if (
    typeof language !== "string" ||
    !VALID_LANGUAGES.has(language as SubmissionLanguage)
  ) {
    return;
  }

  if (
    typeof code !== "string" ||
    code.length > 20000 ||
    code.trim().length === 0 ||
    /[\0\uD800-\uDFFF]/u.test(code)
  ) {
    return;
  }

  return { roundId, roundNumber, language, code };
}

export async function handleSubmitCode(
  io: Server,
  socket: Socket,
  payload: unknown
): Promise<void> {
  // 1. Payload validation
  const submission = readSubmission(payload);
  if (!submission) {
    socket.emit("room-error", "Invalid submission");
    return;
  }

  const { language, code } = submission;

  // 2. Sender must be in a room (using socket.data.userId only)
  const userId = socket.data.userId as string | undefined;
  if (!userId) {
    socket.emit("room-error", "You are not in a room");
    return;
  }

  const room = getRoomByUserId(userId);
  if (!room) {
    socket.emit("room-error", "You are not in a room");
    return;
  }

  // 3. Room status check
  if (
    room.status !== "playing" ||
    room.ending ||
    !room.matchId ||
    !room.problemId ||
    room.endsAt === undefined
  ) {
    socket.emit("room-error", "No match is running");
    return;
  }

  if (submission.roundId !== room.matchId || submission.roundNumber !== room.roundNumber) {
    socket.emit("room-error", "This submission belongs to a different round.");
    return;
  }

  // 4. Server clock time check
  if (Date.now() >= room.endsAt) {
    socket.emit("room-error", "Time is up");
    return;
  }

  // 5. One at a time per player
  if (inFlightSubmissions.has(userId)) {
    socket.emit("room-error", "Your last submission is still being judged");
    return;
  }

  // 6. Cooldown and per-match submission limit
  const now = Date.now();
  const lastTime = lastSubmissionTimes.get(userId);
  if (lastTime !== undefined && now - lastTime < SUBMISSION_COOLDOWN_MS) {
    socket.emit("room-error", "Please wait a few seconds");
    return;
  }

  const matchId = room.matchId;
  const problemId = room.problemId;
  const submissionCounts = room.submissionCounts ??= new Map();
  const submissionCount = submissionCounts.get(userId) ?? 0;
  if (submissionCount >= 30) {
    socket.emit("room-error", "Submission limit reached");
    return;
  }

  inFlightSubmissions.add(userId);
  lastSubmissionTimes.set(userId, now);
  submissionCounts.set(userId, submissionCount + 1);
  const refundAttempt = () => {
    if (rooms.get(room.roomCode) !== room || room.matchId !== matchId || room.ending ||
        room.status !== "playing" || room.submissionCounts !== submissionCounts) return;
    if (submissionCount) submissionCounts.set(userId, submissionCount);
    else submissionCounts.delete(userId);
  };

  try {
    // 7. Load tests and time limit from the database
    let testCasesRes;
    let problemRes;
    try {
      [testCasesRes, problemRes] = await Promise.all([
        supabaseAdmin
          .from("problem_test_cases")
          .select("input, expected_output, is_sample")
          .eq("problem_id", problemId),
        supabaseAdmin
          .from("problems")
          .select("time_limit_ms")
          .eq("id", problemId)
          .single(),
      ]);
    } catch (dbErr: unknown) {
      refundAttempt();
      const errorMessage =
        dbErr instanceof Error ? dbErr.message : String(dbErr);
      console.error("Database query error:", errorMessage);
      socket.emit("room-error", "Could not judge your code");
      return;
    }

    if (
      testCasesRes.error ||
      problemRes.error ||
      !testCasesRes.data ||
      testCasesRes.data.length === 0 ||
      !problemRes.data ||
      typeof problemRes.data.time_limit_ms !== "number"
    ) {
      refundAttempt();
      socket.emit("room-error", "Could not judge your code");
      return;
    }

    const tests: JudgeTest[] = (
      testCasesRes.data as {
        input: string;
        expected_output: string;
        is_sample: boolean;
      }[]
    ).map((tc) => ({
      input: tc.input,
      expectedOutput: tc.expected_output,
      isSample: tc.is_sample === true,
    }));
    const timeLimitMs = problemRes.data.time_limit_ms;

    // 8. Call Judge0
    let judgeResult: JudgeResult;
    try {
      judgeResult = await judgeSubmission(language, code, tests, timeLimitMs);
    } catch (err: unknown) {
      refundAttempt();
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.error("Judge submission error:", errorMessage);
      socket.emit("room-error", err instanceof JudgeBusyError
        ? "The judge is busy. Try again in a few seconds."
        : "The judge is unavailable. Try again.");
      return;
    }

    const judgedAt = Date.now();
    // At the deadline, count only verdicts already returned by the judge,
    // including those still being saved. Work still being judged does not count.
    if (
      rooms.get(room.roomCode) !== room ||
      room.matchId !== matchId ||
      room.ending ||
      room.status !== "playing" ||
      judgedAt >= room.endsAt
    ) {
      return;
    }

    const sequence = room.verdictSequence = (room.verdictSequence ?? 0) + 1;
    const judgedAtIso = new Date(judgedAt).toISOString();
    const save = (room.verdictWrites ?? Promise.resolve()).then(async () =>
      supabaseAdmin.rpc("record_match_verdict", {
        p_match_id: matchId,
        p_player_id: userId,
        p_language: language,
        p_source_code: code,
        p_passed_tests: judgeResult.passedTests,
        p_total_tests: judgeResult.totalTests,
        p_status: judgeResult.status,
        p_judged_at: judgedAtIso,
        p_sequence: sequence,
      }));
    room.verdictWrites = save.then(() => {}, () => {});
    const { data: saved, error: insertError } = await save;

    if (insertError || saved !== true) {
      if (insertError) console.error("Failed to save submission:", insertError.message);
      socket.emit("room-error", "Could not save your submission. Try again.");
      return;
    }

    // Saving also awaits the database. Never apply an old result to a rematch.
    if (
      rooms.get(room.roomCode) !== room ||
      room.matchId !== matchId ||
      room.status !== "playing" ||
      room.ending
    ) {
      return;
    }

    const summary: SubmissionSummary = {
      roundId: matchId,
      status: judgeResult.status,
      passedTests: judgeResult.passedTests,
      totalTests: judgeResult.totalTests,
    };
    const resultPayload: SubmissionResult = {
      ...summary,
      attempt: submissionCount + 1,
      judgedAt: judgedAtIso,
      language,
      tests: judgeResult.tests,
      message: judgeResult.compileError?.text,
      messageTruncated: judgeResult.compileError?.truncated,
    };
    socket.emit("submission-result", resultPayload);

    const opponent = room.players.find((player) => player.userId !== userId);
    if (opponent?.socketId) {
      const opponentSocket = io.sockets.sockets.get(opponent.socketId);
      opponentSocket?.emit("opponent-submission-result", summary);
    }

    // 12. Winner logic: conclude the match if submitted code was accepted
    if (judgeResult.status === "accepted") {
      await endMatch(io, room, { type: "accepted", winnerUserId: userId });
    }
  } catch (err: unknown) {
    refundAttempt();
    const errorMessage =
      err instanceof Error ? err.message : String(err);
    console.error("Unexpected submit error:", errorMessage);
    socket.emit("room-error", "Could not judge your code");
  } finally {
    inFlightSubmissions.delete(userId);
  }
}
