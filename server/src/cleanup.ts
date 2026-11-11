import { supabaseAdmin } from "./db";
import { rooms } from "./rooms";

export async function cancelStaleMatches(maxAgeMinutes?: number): Promise<void> {
  try {
    const cutoff = maxAgeMinutes === undefined
      ? undefined
      : new Date(Date.now() - maxAgeMinutes * 60 * 1000).toISOString();
    const matchIds: string[] = [];
    const pageSize = 1000;

    // Collect every page before changing statuses, so pagination skips no rows.
    for (let offset = 0; ; offset += pageSize) {
      let query = supabaseAdmin
        .from("matches")
        .select("id")
        .eq("status", "in_progress")
        .order("id")
        .range(offset, offset + pageSize - 1);

      if (cutoff !== undefined) {
        query = query.lt("started_at", cutoff);
      }

      const { data, error } = await query;
      if (error) {
        console.error(error.message);
        return;
      }

      matchIds.push(...(data ?? []).map((match) => match.id as string));
      if (!data || data.length < pageSize) break;
    }

    let cancelledCount = 0;
    for (const id of matchIds) {
      // Recheck current rooms after each await; startup cancels all orphans.
      if (maxAgeMinutes !== undefined &&
          Array.from(rooms.values()).some((room) => room.matchId === id)) {
        continue;
      }

      try {
        const { error } = await supabaseAdmin.rpc("finish_match", {
          p_match_id: id,
          p_winner_id: null,
          p_is_draw: true,
          p_end_reason: "cancelled",
          p_rated: false,
        });

        if (error) {
          console.error(error.message);
        } else {
          cancelledCount++;
        }
      } catch (error) {
        console.error(error instanceof Error ? error.message : "Match cleanup failed");
      }
    }

    console.log(`Cancelled stale matches: ${cancelledCount}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Match cleanup failed");
  }
}
