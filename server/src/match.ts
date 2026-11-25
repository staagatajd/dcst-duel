import { Server, Socket } from "socket.io";
import { getRoomByUserId, rooms, toRoomState, clearGraceTimers, removeRoomPlayer } from "./rooms";
import { supabaseAdmin } from "./db";
import { endMatch } from "./finish";
import { publishRooms } from "./discovery";

export const MATCH_TIME_LIMIT_SECONDS = 15 * 60;

// Pick one active problem, excluding the previous round on rematch.
// Distinguish an empty active pool from a pool containing only the previous problem.
async function pickRandomProblemId(previousProblemId?: string): Promise<{
  problemId: string | null;
  hasActiveProblems: boolean;
}> {
  const { data, error } = await supabaseAdmin.from("problems").select("id").eq("is_active", true);

  if (error || !data || data.length === 0) {
    return { problemId: null, hasActiveProblems: false };
  }

  const candidates = data.filter((problem) => problem.id !== previousProblemId);
  if (candidates.length === 0) return { problemId: null, hasActiveProblems: true };
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  return { problemId: pick.id as string, hasActiveProblems: true };
}

// What both players are allowed to see about a problem.
// Difficulty is intentionally omitted — players should not see it.
interface MatchProblem {
  title: string;
  description: string;
  samples: { input: string; expectedOutput: string }[];
}

// Load a problem and its PUBLIC sample tests only.
// Hidden tests (is_sample = false) must never be sent to players.
async function loadProblemForPlayers(
  problemId: string
): Promise<MatchProblem | null> {
  const { data: problem, error } = await supabaseAdmin
    .from("problems")
    .select("title, description")
    .eq("id", problemId)
    .single();

  if (error || !problem) {
    return null;
  }

  const { data: samples, error: samplesError } = await supabaseAdmin
    .from("problem_test_cases")
    .select("input, expected_output")
    .eq("problem_id", problemId)
    .eq("is_sample", true); // <- this line keeps hidden tests private

  if (samplesError || !samples) {
    return null;
  }

  return {
    title: problem.title,
    description: problem.description,
    samples: samples.map((s) => ({
      input: s.input,
      expectedOutput: s.expected_output,
    })),
  };
}


export async function handleStartMatch(
  io: Server,
  socket: Socket,
): Promise<void> {
  const userId = socket.data.userId;
  const room = getRoomByUserId(userId);

  // Guard 1: the sender must be in a room.
  // This one goes first, because the other guards use "room".
  if (!room) {
    socket.emit("room-error", "You are not in a room");
    return;
  }

  // Guard 2: only the host can start the match.
  if (room.hostUserId !== userId) {
    socket.emit("room-error", "Only the host can start the match");
    return;
  }

  if (room.removals?.size) {
    socket.emit("room-error", "Room is no longer available");
    return;
  }
  if (room.readyExpiresAt !== undefined && room.readyExpiresAt <= Date.now()) {
    socket.emit("room-error", "Room expired");
    return;
  }

  // Guard 3: the room needs both players.
  if (room.players.length < 2) {
    socket.emit("room-error", "Waiting for an opponent");
    return;
  }
  if (room.players.some((player) => player.disconnected)) {
    socket.emit("room-error", "Waiting for both players to reconnect");
    return;
  }

  // Guard 4: don't start the same match twice.
  if (room.status === "playing") {
    socket.emit("room-error", "The match already started");
    return;
  }

  if (room.awaitingRematch && !room.players.every((p) => room.rematchReady?.has(p.userId))) {
    socket.emit("room-error", "Both players must agree to a rematch");
    return;
  }

  // Lock the room first, so a second "start-match" fails Guard 4
  // while we wait for the database.
  const previousStatus = room.status;
  room.status = "playing";

  const undoLock = async () => {
    if (rooms.get(room.roomCode) === room && room.status === "playing") {
      room.status = previousStatus;
      if (!room.visibility) clearGraceTimers(room);
      for (const player of [...room.players]) {
        if ((!room.visibility && player.disconnected) || room.pendingLeaves?.has(player.userId)) {
          await removeRoomPlayer(io, room, player.userId);
        }
      }
      delete room.pendingLeaves;
      if (rooms.get(room.roomCode) !== room) return;
      room.rematchReady?.clear();
      io.to(room.roomCode).emit("room-state", toRoomState(room));
    }
  };

  try {
    const { problemId, hasActiveProblems } = room.reservationId
      ? { problemId: room.problemId, hasActiveProblems: Boolean(room.problemId) }
      : await pickRandomProblemId(room.lastProblemId);

    // The room may have changed while we waited (a player left).
    // If so, stop quietly. The leave code already fixed the status.
    if (
      rooms.get(room.roomCode) !== room ||
      room.status !== "playing" ||
      room.players.length < 2
    ) {
      return;
    }

    if (!problemId) {
      await undoLock();
      io.to(room.roomCode).emit("room-error", hasActiveProblems && room.lastProblemId
        ? "No different problem available. Add another problem before starting a rematch."
        : "No problems available");
      return;
    }

    // Load only the public problem payload before activating the reservation.
    const problem = await loadProblemForPlayers(problemId);
    if (!problem) {
      await undoLock();
      socket.emit("room-error", "Could not start the match");
      return;
    }

    // The host is player 1. The other player is player 2.
    const guest = room.players.find((p) => p.userId !== room.hostUserId);
    if (!guest) {
      await undoLock();
      return;
    }

    // Build the match clock timestamps.
    const startedAt = new Date();
    const endsAt = startedAt.getTime() + MATCH_TIME_LIMIT_SECONDS * 1000;

    // Save the match in the database.
    const fields = {
        problem_id: problemId,
        player1_id: room.hostUserId,
        player2_id: guest.userId,
        status: "in_progress",
        match_time_limit_seconds: MATCH_TIME_LIMIT_SECONDS,
        started_at: startedAt.toISOString(),
        room_code: room.roomCode,
        visibility: room.visibility ?? "private",
        host_available: false,
      };
    const query = room.reservationId
      ? supabaseAdmin.from("matches").update(fields).eq("id", room.reservationId)
          .eq("status", "waiting").eq("player1_id", room.hostUserId)
          .eq("player2_id", guest.userId).gt("expires_at", startedAt.toISOString())
      : supabaseAdmin.from("matches").insert(fields);
    const { data: match, error: insertError } = await query.select("id").single();

    if (insertError || !match) {
      await undoLock();
      socket.emit("room-error", "Could not start the match");
      return;
    }

    // The room may have changed again while we waited. Cancel the saved row
    // through the shared completion RPC so no active orphan is left.
    if (
      rooms.get(room.roomCode) !== room ||
      room.status !== "playing" ||
      room.players.length < 2
    ) {
      await supabaseAdmin.rpc("finish_match", {
        p_match_id: match.id, p_winner_id: null, p_is_draw: true,
        p_end_reason: "cancelled", p_rated: false,
      });
      return;
    }

    room.problemId = problemId;
    room.matchId = match.id as string;
    room.reservationId = match.id as string;
    room.endsAt = endsAt;
    delete room.readyExpiresAt;
    if (room.pendingLeaves?.size) {
      const leaver = room.pendingLeaves.values().next().value as string;
      await endMatch(io, room, room.pendingLeaves.size === 2
        ? { type: "abandoned" } : { type: "forfeit", leaverUserId: leaver });
      return;
    }
    room.roundNumber = (room.roundNumber ?? 0) + 1;
    delete room.awaitingRematch;
    delete room.rematchReady;
    room.matchStarting = {
      roomCode: room.roomCode,
      roundId: room.matchId,
      roundNumber: room.roundNumber,
      problem,
      endsAt,
    };
    io.to(room.roomCode).emit("match-starting", { ...room.matchStarting, serverNow: Date.now() });
    io.to(room.roomCode).emit("room-state", toRoomState(room));
    room.matchTimer = setTimeout(() => {
      endMatch(io, room, { type: "time_up" }).catch((err) => {
        console.error(
          "time_up endMatch failed:",
          err instanceof Error ? err.message : String(err)
        );
      });
    }, Math.max(0, room.endsAt - Date.now()));
    if (room.visibility) await publishRooms(io);
  } catch {
    // Unexpected error: undo the lock so the host can try again.
    await undoLock();
    socket.emit("room-error", "Could not start the match");
  }
}

/** Both players consent on the result screen before a rematch can start. */
export async function handleRematch(io: Server, socket: Socket): Promise<void> {
  const room = getRoomByUserId(socket.data.userId);
  if (!room || !room.awaitingRematch || room.status === "playing" || room.players.length !== 2) {
    socket.emit("room-error", "Rematch is not available");
    return;
  }
  (room.rematchReady ??= new Set()).add(socket.data.userId);
  io.to(room.roomCode).emit("room-state", toRoomState(room));
  if (!room.players.every((p) => room.rematchReady?.has(p.userId))) return;

  const host = room.players.find((p) => p.userId === room.hostUserId);
  const hostSocket = host && io.sockets.sockets.get(host.socketId);
  if (!hostSocket?.connected) {
    room.rematchReady.clear();
    io.to(room.roomCode).emit("room-state", toRoomState(room));
    return;
  }
  await handleStartMatch(io, hostSocket);
}
