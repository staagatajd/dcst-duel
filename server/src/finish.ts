import { Server } from "socket.io";
import { Room, rooms, toRoomState } from "./rooms";
import { supabaseAdmin } from "./db";
import { MATCH_TIME_LIMIT_SECONDS } from "./match";
import { clearMatchState } from "./submit";

export type EndMatchReason =
  | { type: "accepted"; winnerUserId: string }
  | { type: "time_up" }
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
 * Returns { passed: 0, total: 0 } if no submissions exist.
 */
function getBestSubmission(
  submissions: { player_id: string; passed_tests: number; total_tests: number }[],
  userId: string
): PlayerBest {
  const userSubs = submissions.filter((s) => s.player_id === userId);
  if (userSubs.length === 0) {
    return { passed: 0, total: 0 };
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
function cleanupMatch(io: Server, room: Room, matchId: string): void {
  const userIds = room.players.map((p) => p.userId);
  clearMatchState(matchId, userIds);

  if (rooms.get(room.roomCode) === room) {
    room.status = room.players.length >= 2 ? "ready" : "waiting";
    delete room.matchId;
    delete room.problemId;
    delete room.endsAt;
    delete room.ending;
    if (room.matchTimer) {
      clearTimeout(room.matchTimer);
      delete room.matchTimer;
    }
    io.to(room.roomCode).emit("room-state", toRoomState(room));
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
  if (room.matchTimer) {
    clearTimeout(room.matchTimer);
    room.matchTimer = undefined;
  }

  const matchId = room.matchId;

  // Read match submissions to evaluate outcomes and player best stats
  const { data: submissions, error: subError } = await supabaseAdmin
    .from("submissions")
    .select("player_id, passed_tests, total_tests")
    .eq("match_id", matchId);

  if (subError) {
    console.error(subError.message);
    room.ending = false;
    io.to(room.roomCode).emit("room-error", "Could not finish the match");
    return;
  }

  // 2. Decide the result based on the finish reason
  let p_winner_id: string | null = null;
  let p_is_draw = false;
  let p_end_reason: string = how.type;
  let p_rated = true;

  if (how.type === "accepted") {
    // The submitter solved the problem first: decisive win, rated
    p_winner_id = how.winnerUserId;
    p_is_draw = false;
    p_end_reason = "accepted";
    p_rated = true;
  } else if (how.type === "time_up") {
    // Match timer expired: compare each player's highest passed tests
    const p1 =
      room.players.find((p) => p.userId === room.hostUserId) ?? room.players[0];
    const p2 =
      room.players.find((p) => p.userId !== p1.userId) ?? room.players[1];

    const p1Best = getBestSubmission(submissions ?? [], p1.userId);
    const p2Best = getBestSubmission(submissions ?? [], p2.userId);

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
  } else if (how.type === "forfeit") {
    // Player left: if under 60 seconds have elapsed since start, cancel match
    const endsAt = room.endsAt ?? Date.now();
    const startedAt = endsAt - MATCH_TIME_LIMIT_SECONDS * 1000;
    const elapsedMs = Date.now() - startedAt;

    if (elapsedMs < 60 * 1000) {
      p_winner_id = null;
      p_is_draw = true;
      p_end_reason = "cancelled";
      p_rated = false;
    } else {
      const otherPlayer = room.players.find((p) => p.userId !== how.leaverUserId);
      p_winner_id = otherPlayer ? otherPlayer.userId : null;
      p_is_draw = false;
      p_end_reason = "forfeit";
      p_rated = true;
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
    console.error(error.message);
    room.ending = false;
    io.to(room.roomCode).emit("room-error", "Could not finish the match");
    return;
  }

  // If already finished, skip emitting results and proceed directly to cleanup
  if (!data) {
    cleanupMatch(io, room, matchId);
    return;
  }

  const result = data as FinishMatchRpcResult;

  // 4. Send personalized "match-finished" payload to remaining players
  for (const player of room.players) {
    if (how.type === "forfeit" && player.userId === how.leaverUserId) {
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

    const yourBest = getBestSubmission(submissions ?? [], player.userId);
    const opponentBest = opponent
      ? getBestSubmission(submissions ?? [], opponent.userId)
      : { passed: 0, total: 0 };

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
      yourBest,
      opponentBest,
    });
  }

  // 5. Cleanup match state
  cleanupMatch(io, room, matchId);
}
