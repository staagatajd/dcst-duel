import { Server, Socket } from "socket.io";
import { supabaseAdmin } from "./db";
import type { Room } from "./rooms";
import { clientErrorMessage } from "./client-errors";
import { describeError } from "./errors";

export const DISCOVERY_CHANNEL = "public-room-browser";
export const OPEN_ROOM_TIMEOUT_MS = 5 * 60_000;
export const READY_ROOM_TIMEOUT_MS = 5 * 60_000;

function openRoomTimeoutMs(): number {
  const testTimeout = Number(process.env.TEST_OPEN_ROOM_TIMEOUT_MS);
  return process.env.NODE_ENV === "test" && Number.isInteger(testTimeout) &&
    testTimeout > 0 && testTimeout <= 2_147_483_647
    ? testTimeout : OPEN_ROOM_TIMEOUT_MS;
}

export interface WaitingMatch {
  id: string;
  room_code: string;
  player1_id: string;
  player2_id: string | null;
  problem_id: string;
  visibility: "public" | "private";
  expires_at: string;
  open_expires_at: string | null;
}

export async function createReservation(room: Room): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("create_waiting_room", {
    p_host: room.hostUserId, p_code: room.roomCode,
    p_visibility: room.visibility ?? "private",
  });
  if (error || !data) {
    console.error("Room creation failed:", describeError(error ?? "No reservation returned"));
    throw new Error(clientErrorMessage(error ?? "Could not create room"));
  }
  const saved = data as WaitingMatch;
  room.reservationId = saved.id;
  room.problemId = saved.problem_id;
  try {
    await resetOpenRoomDeadline(room);
    if (!room.openExpiresAt) throw new Error("Room is no longer available");
  } catch (error) {
    await releaseReservation(room, room.hostUserId);
    delete room.reservationId;
    throw error;
  }
}

/** Start a fresh deadline when a host begins waiting alone, never on renewal. */
export async function resetOpenRoomDeadline(room: Room): Promise<void> {
  if (!room.reservationId) return;
  delete room.openExpiresAt;
  const deadline = Date.now() + openRoomTimeoutMs();
  const { data, error } = await supabaseAdmin.from("matches")
    .update({ open_expires_at: new Date(deadline).toISOString() })
    .eq("id", room.reservationId).eq("status", "waiting").is("player2_id", null)
    .select("id");
  if (error) {
    console.error("Room expiry update failed:", describeError(error));
    throw new Error("Could not set room expiry. Please retry.");
  }
  if (data?.length) room.openExpiresAt = deadline;
}

export async function releaseReservation(room: Room, userId: string): Promise<boolean> {
  if (!room.reservationId) return false;
  const { data, error } = await supabaseAdmin.rpc("release_waiting_room", {
    p_match: room.reservationId, p_player: userId,
  });
  if (error) {
    console.error("Room release failed:", describeError(error));
    throw new Error("Could not leave room. Please retry.");
  }
  return data === true;
}

export async function setHostAvailability(room: Room, available: boolean): Promise<void> {
  if (!room.reservationId || room.status === "playing") return;
  const renew = available && room.status === "waiting";
  const update = supabaseAdmin.from("matches").update({
    host_available: available,
    ...(renew ? { expires_at: new Date(Date.now() + 60_000).toISOString() } : {}),
  }).eq("id", room.reservationId).eq("status", "waiting")
    .gt("expires_at", new Date().toISOString());
  const { error } = await (renew ? update.is("player2_id", null) : update);
  if (error) {
    console.error("Room availability update failed:", describeError(error));
    throw new Error("Could not update room availability");
  }
}

// Serialize reads AND sends so an older snapshot cannot overwrite a newer one.
// Full snapshots also let a reconnect recover missed events without a revision log.
let broadcasts: Promise<void> = Promise.resolve();
export function publishRooms(io: Server, socket?: Socket): Promise<void> {
  const send = async () => {
    try {
      const { data, error } = await supabaseAdmin.from("matches")
        .select("room_code, profiles!matches_player1_id_fkey(username), problems(title)")
        .eq("visibility", "public").eq("status", "waiting")
        .eq("host_available", true).is("player2_id", null)
        .gt("open_expires_at", new Date().toISOString())
        .gt("expires_at", new Date().toISOString()).order("room_code").limit(500);
      if (error) throw error;
      const list = (data ?? []).map((row) => ({
        roomCode: row.room_code,
        hostUsername: (row.profiles as unknown as { username: string })?.username ?? "Host",
        problemTitle: (row.problems as unknown as { title: string })?.title ?? "Coding challenge",
        mode: "Race", playerCount: 1,
      }));
      (socket ?? io.to(DISCOVERY_CHANNEL)).emit("rooms:list", list);
    } catch (error) {
      console.error("Room discovery failed:", describeError(error));
      (socket ?? io.to(DISCOVERY_CHANNEL)).emit("rooms:error", "Room discovery is temporarily unavailable. Retrying…");
    }
  };
  broadcasts = broadcasts.then(send, send);
  return broadcasts;
}
