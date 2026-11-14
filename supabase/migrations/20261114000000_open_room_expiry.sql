-- Keep the empty-room deadline separate from the renewable connection lease.
ALTER TABLE public.matches ADD COLUMN open_expires_at TIMESTAMPTZ
    DEFAULT (now() + interval '5 minutes'); -- Must match OPEN_ROOM_TIMEOUT_MS in discovery.ts.

UPDATE public.matches
SET open_expires_at = COALESCE(expires_at, now())
WHERE status = 'waiting' AND player2_id IS NULL;

CREATE OR REPLACE FUNCTION public.reserve_room_slot(
    p_player UUID, p_code TEXT, p_public_only BOOLEAN
)
RETURNS public.matches
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_match public.matches;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_player::text, 0));
    IF EXISTS (
        SELECT 1 FROM public.matches
        WHERE status <> 'finished'
          AND (player1_id = p_player OR player2_id = p_player)
    ) THEN
        RAISE EXCEPTION 'You are already in a room';
    END IF;

    -- This UPDATE and expiry take the same row lock and recheck their predicates
    -- after a competing writer commits. Only one of join/expiry can succeed.
    UPDATE public.matches
    SET player2_id = p_player, open_expires_at = NULL,
        expires_at = now() + interval '60 seconds'
    WHERE room_code = p_code AND status = 'waiting'
      AND player2_id IS NULL AND player1_id <> p_player
      AND host_available AND expires_at > now()
      AND (open_expires_at IS NULL OR open_expires_at > now())
      AND (NOT p_public_only OR visibility = 'public')
    RETURNING * INTO v_match;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room is full or no longer available';
    END IF;
    RETURN v_match;
END $$;

CREATE OR REPLACE FUNCTION public.expire_waiting_rooms()
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    UPDATE public.matches
    SET status = 'finished', end_reason = 'cancelled',
        ended_at = now(), host_available = FALSE
    WHERE status = 'waiting'
      AND (
        expires_at IS NULL OR expires_at <= now()
        OR (player2_id IS NULL AND host_available AND open_expires_at <= now())
      );
$$;
