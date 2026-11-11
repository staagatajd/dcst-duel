import { Server, Socket } from "socket.io";
import { supabaseAdmin } from "./db";
import type { Room } from "./rooms";

export const DISCOVERY_CHANNEL = "public-room-browser";
export interface WaitingMatch {
  id: string;
  room_code: string;
  player1_id: string;
  player2_id: string | null;
  problem_id: string;
  visibility: "public" | "private";
  expires_at: string;
}

export async function createReservation(room: Room): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("create_waiting_room", {
    p_host: room.hostUserId, p_code: room.roomCode,
    p_visibility: room.visibility ?? "private",
  });
  if (error || !data) throw new Error(error?.message ?? "Could not create room");
  const saved = data as WaitingMatch;
  room.reservationId = saved.id;
  room.problemId = saved.problem_id;
}

export async function releaseReservation(room: Room, userId: string): Promise<void> {
  if (!room.reservationId) return;
  const { error } = await supabaseAdmin.rpc("release_waiting_room", {
    p_match: room.reservationId, p_player: userId,
  });
  if (error) throw new Error("Could not leave room. Please retry.");
}

export async function setHostAvailability(room: Room, available: boolean): Promise<void> {
  if (!room.reservationId || room.status === "playing") return;
  const { error } = await supabaseAdmin.from("matches").update({
    host_available: available,
    ...(available ? { expires_at: new Date(Date.now() + 60_000).toISOString() } : {}),
  }).eq("id", room.reservationId).eq("status", "waiting")
    .gt("expires_at", new Date().toISOString());
  if (error) throw new Error("Could not update room availability");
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
        .gt("expires_at", new Date().toISOString()).order("room_code").limit(500);
      if (error) throw error;
      const list = (data ?? []).map((row) => ({
        roomCode: row.room_code,
        hostUsername: (row.profiles as unknown as { username: string })?.username ?? "Host",
        problemTitle: (row.problems as unknown as { title: string })?.title ?? "Coding challenge",
        mode: "Race", playerCount: 1,
      }));
      (socket ?? io.to(DISCOVERY_CHANNEL)).emit("rooms:list", list);
    } catch {
      (socket ?? io.to(DISCOVERY_CHANNEL)).emit("rooms:error", "Room discovery is temporarily unavailable. Retrying…");
    }
  };
  broadcasts = broadcasts.then(send, send);
  return broadcasts;
}
