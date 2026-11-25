CREATE OR REPLACE FUNCTION public.reserve_room_slot(
    p_player UUID, p_code TEXT, p_public_only BOOLEAN
)
RETURNS public.matches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_match public.matches;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_player::text, 0));
    IF EXISTS (
        SELECT 1 FROM public.matches WHERE status <> 'finished'
          AND (player1_id = p_player OR player2_id = p_player)
    ) THEN
        RAISE EXCEPTION 'You are already in a room';
    END IF;

    UPDATE public.matches
    SET player2_id = p_player, open_expires_at = NULL,
        expires_at = now() + INTERVAL '5 minutes'
    WHERE room_code = p_code AND status = 'waiting'
      AND player2_id IS NULL AND player1_id <> p_player
      AND host_available AND expires_at > now()
      AND (open_expires_at IS NULL OR open_expires_at > now())
      AND (NOT p_public_only OR visibility = 'public')
    RETURNING * INTO v_match;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room is full or no longer available'; END IF;
    RETURN v_match;
END $$;

CREATE OR REPLACE FUNCTION public.release_waiting_room(p_match UUID, p_player UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    UPDATE public.matches SET status = 'finished', end_reason = 'cancelled',
        ended_at = now(), host_available = FALSE
    WHERE id = p_match AND player1_id = p_player AND status = 'waiting';
    IF FOUND THEN RETURN TRUE; END IF;

    UPDATE public.matches SET player2_id = NULL,
        expires_at = now() + INTERVAL '60 seconds',
        open_expires_at = now() + INTERVAL '5 minutes'
    WHERE id = p_match AND player2_id = p_player AND status = 'waiting';
    RETURN FOUND;
END $$;
