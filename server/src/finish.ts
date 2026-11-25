import { Server } from "socket.io";
import { Room, rooms, toRoomState, removeRoomPlayer, clearGraceTimers } from "./rooms";
import { supabaseAdmin } from "./db";
import { MATCH_TIME_LIMIT_SECONDS } from "./match";
import { clearMatchState } from "./submit";
import { publishRooms, READY_ROOM_TIMEOUT_MS } from "./discovery";

export type EndMatchReason =
  | { type: "accepted"; winnerUserId: string }
  | { type: "time_up" }
  | { type: "abandoned" }
  | { type: "forfeit"; leaverUserId: string };

interface FinishMatchRpcResult {
  winner_id: string | null;
  is_draw: boolean;
  end_reason: string;
  player1_id: string;
  player2_id: string;
  player1_rating_change: number;
  player2_rating_change: number;
  player1_rating_after: number;
  player2_rating_after: number;
}

interface PlayerBest {
  passed: number;
  total: number;
}

/**
 * Get a player's best submission by highest passed_tests.
 * Uses the problem's test count even if a player never submitted.
 */
function getBestSubmission(
  submissions: { player_id: string; passed_tests: number; total_tests: number }[],
  userId: string,
  totalTests: number
): PlayerBest {
  const userSubs = submissions.filter((s) => s.player_id === userId);
  if (userSubs.length === 0) {
    return { passed: 0, total: totalTests };
  }

  let best: PlayerBest = {
    passed: userSubs[0].passed_tests,
    total: userSubs[0].total_tests,
  };

  for (let i = 1; i < userSubs.length; i++) {
    if (userSubs[i].passed_tests > best.passed) {
      best = {
        passed: userSubs[i].passed_tests,
        total: userSubs[i].total_tests,
      };
    }
  }

  return best;
}

/**
 * Clean up match state and in-memory counters.
 */
async function cleanupMatch(io: Server, room: Room, matchId: string): Promise<void> {
  const userIds = room.players.map((p) => p.userId);
  clearMatchState(matchId, userIds);

  if (rooms.get(room.roomCode) === room && room.matchId === matchId) {
    clearGraceTimers(room);
    delete room.matchStarting;
    room.status = room.players.length >= 2 ? "ready" : "waiting";
    if (room.status === "ready") room.readyExpiresAt = Date.now() + READY_ROOM_TIMEOUT_MS;
    delete room.matchId;
    delete room.reservationId;
    room.lastProblemId = room.problemId;
    delete room.problemId;
    delete room.endsAt;
    delete room.ending;
    delete room.verdictWrites;
    delete room.verdictSequence;
    room.awaitingRematch = true;
    room.rematchReady = new Set();
    if (room.matchTimer) {
      clearTimeout(room.matchTimer);
      delete room.matchTimer;
    }
    const pendingLeaves = new Set(room.pendingLeaves);
    for (const player of room.players) {
      if (player.disconnected) pendingLeaves.add(player.userId);
    }
    delete room.pendingLeaves;
    for (const userId of pendingLeaves ?? []) {
      await removeRoomPlayer(io, room, userId);
    }
    if (rooms.get(room.roomCode) === room) {
      io.to(room.roomCode).emit("room-state", toRoomState(room));
    }
  }
}

/**
 * Conclude an active match, update ratings, notify players, and clean up room state.
 */
export async function endMatch(
  io: Server,
  room: Room,
  how: EndMatchReason
): Promise<void> {
  // 1. Guard against double-finish and invalid match state
  if (room.status !== "playing" || !room.matchId || room.ending) {
    return;
  }

  room.ending = true;
  clearGraceTimers(room);
  if (room.matchTimer) {
    clearTimeout(room.matchTimer);
    room.matchTimer = undefined;
  }

  const matchId = room.matchId;
  const requestedAt = Date.now();

  const attempt = async (): Promise<void> => {
    if (rooms.get(room.roomCode) !== room || room.matchId !== matchId) return;
    try {
      // Include verdicts already returned while the round was open, even if their saves are pending.
      await room.verdictWrites;
      const { data: submissions, error: subError } = await supabaseAdmin.rpc(
        "lock_match_verdicts", { p_match_id: matchId },
      );

      if (subError) {
        throw new Error(subError.message);
      }

      const { count: totalTests, error: testsError } = await supabaseAdmin
        .from("problem_test_cases")
        .select("id", { count: "exact", head: true })
        .eq("problem_id", room.problemId);
      if (testsError) throw new Error(testsError.message);
      if (totalTests === null) throw new Error("Could not count problem tests");

      // 2. Decide the result based on the finish reason
      let p_winner_id: string | null = null;
      let p_is_draw = false;
      let p_end_reason: string = how.type;
      let p_rated = true;

      const firstAccepted = submissions?.find((submission: { status: string }) =>
        submission.status === "accepted");
      if (firstAccepted || how.type === "accepted") {
        // The submitter solved the problem first: decisive win, rated
        p_winner_id = firstAccepted?.player_id ?? (how.type === "accepted" ? how.winnerUserId : null);
        p_is_draw = false;
        p_end_reason = "accepted";
        p_rated = true;
      } else if (how.type === "time_up") {
        // Match timer expired: compare each player's highest passed tests
        const p1 =
          room.players.find((p) => p.userId === room.hostUserId) ?? room.players[0];
        const p2 =
          room.players.find((p) => p.userId !== p1.userId) ?? room.players[1];

        const p1Best = getBestSubmission(submissions ?? [], p1.userId, totalTests);
        const p2Best = getBestSubmission(submissions ?? [], p2.userId, totalTests);

        p_end_reason = "time_up";
        if (p1Best.passed > p2Best.passed) {
          p_winner_id = p1.userId;
          p_is_draw = false;
          p_rated = true;
        } else if (p2Best.passed > p1Best.passed) {
          p_winner_id = p2.userId;
          p_is_draw = false;
          p_rated = true;
        } else {
          p_winner_id = null;
          p_is_draw = true;
          if (p1Best.passed === 0 && p2Best.passed === 0) {
            // Both players failed all tests or made no submissions: draw, unrated
            p_rated = false;
          } else {
            // Equal passed tests (> 0): draw, rated
            p_rated = true;
          }
        }
      } else if (how.type === "abandoned") {
        p_winner_id = null;
        p_is_draw = true;
        p_end_reason = "cancelled";
        p_rated = false;
      } else if (how.type === "forfeit") {
        // Allow one unrated early cancellation per player in a rolling day.
        const endsAt = room.endsAt ?? Date.now();
        const startedAt = endsAt - MATCH_TIME_LIMIT_SECONDS * 1000;
        const elapsedMs = requestedAt - startedAt;

        let canCancel = false;
        if (elapsedMs < 60 * 1000) {
          const { data, error } = await supabaseAdmin.rpc("claim_early_duel_cancel", {
            p_match_id: matchId,
            p_player_id: how.leaverUserId,
            p_requested_at: new Date(requestedAt).toISOString(),
          });
          if (error) throw new Error(error.message);
          canCancel = data === true;
        }
        if (canCancel) {
          p_winner_id = null;
          p_is_draw = true;
          p_end_reason = "cancelled";
          p_rated = false;
        } else {
          const otherPlayer = room.players.find((p) => p.userId !== how.leaverUserId);
          p_winner_id = otherPlayer ? otherPlayer.userId : null;
          p_is_draw = false;
          p_end_reason = "forfeit";
          p_rated = p_winner_id !== null && (submissions ?? []).some(
            (submission: { player_id: string }) => submission.player_id === p_winner_id);
        }
      }

      // 3. Call finish_match database function
      const { data, error } = await supabaseAdmin.rpc("finish_match", {
        p_match_id: matchId,
        p_winner_id,
        p_is_draw,
        p_end_reason,
        p_rated,
      });

      if (error) {
        throw new Error(error.message);
      }

      // Recover a committed result if its RPC response was lost during an outage.
      let result = data as FinishMatchRpcResult | null;
      if (!result) {
        const { data: saved, error: savedError } = await supabaseAdmin
          .from("matches")
          .select("status, winner_id, is_draw, end_reason, player1_id, player2_id, player1_rating_change, player2_rating_change, player1_rating_after, player2_rating_after")
          .eq("id", matchId)
          .single();
        if (savedError) throw new Error(savedError.message);
        if (!saved || saved.status !== "finished") {
          throw new Error("Match result is not available");
        }
        result = saved as FinishMatchRpcResult;
      }

      // Refresh trusted in-memory ratings before broadcasting the next room state.
      for (const player of room.players) {
        player.rating = player.userId === result.player1_id
          ? result.player1_rating_after : result.player2_rating_after;
        const socket = io.sockets.sockets.get(player.socketId);
        if (socket) socket.data.rating = player.rating;
      }

      // 4. Send personalized "match-finished" payload to remaining players
      for (const player of room.players) {
        if (room.pendingLeaves?.has(player.userId)) {
          continue;
        }

        const socket = io.sockets.sockets.get(player.socketId);
        if (!socket || !socket.connected) {
          continue;
        }

        const isP1 = player.userId === result.player1_id;
        const ratingAfter = isP1
          ? result.player1_rating_after
          : result.player2_rating_after;
        const ratingChange = isP1
          ? result.player1_rating_change
          : result.player2_rating_change;
        const ratingBefore = ratingAfter - ratingChange;

        const opponent = room.players.find((p) => p.userId !== player.userId);
        const opponentUsername = opponent ? opponent.username : "Opponent";

        const yourBest = getBestSubmission(submissions ?? [], player.userId, totalTests);
        const opponentBest = opponent
          ? getBestSubmission(submissions ?? [], opponent.userId, totalTests)
          : { passed: 0, total: totalTests };

        let outcome: "win" | "loss" | "draw" | "cancelled";
        if (result.end_reason === "cancelled") {
          outcome = "cancelled";
        } else if (result.is_draw) {
          outcome = "draw";
        } else if (result.winner_id === player.userId) {
          outcome = "win";
        } else {
          outcome = "loss";
        }

        socket.emit("match-finished", {
          outcome,
          reason: result.end_reason,
          ratingBefore,
          ratingAfter,
          ratingChange,
          opponentUsername,
          opponentRating: isP1 ? result.player2_rating_after : result.player1_rating_after,
          yourBest,
          opponentBest,
        });
      }

      // 5. Cleanup match state
      await cleanupMatch(io, room, matchId);
      if (room.visibility) await publishRooms(io);
    } catch (error: unknown) {
      console.error(error instanceof Error ? error.message : String(error));
      if (rooms.get(room.roomCode) !== room || room.matchId !== matchId) return;
      io.to(room.roomCode).emit("room-error", "Could not finish the match. Retrying...");
      // Preserve the original result and timestamp; block rematches until saved.
      room.matchTimer = setTimeout(() => {
        void attempt();
      }, 3000);
    }
  };

  await attempt();
}
