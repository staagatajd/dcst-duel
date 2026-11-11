-- Waiting rooms are match reservations; gameplay and finish_match remain shared.
ALTER TABLE public.matches
    ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('public', 'private')),
    ADD COLUMN expires_at TIMESTAMPTZ,
    ADD COLUMN host_available BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT different_room_players CHECK (player2_id IS DISTINCT FROM player1_id);

-- A room code can be reused for a rematch, but never for two active matches.
ALTER TABLE public.matches DROP CONSTRAINT matches_room_code_key;
CREATE UNIQUE INDEX matches_active_room_code ON public.matches(room_code)
    WHERE status <> 'finished';
CREATE INDEX matches_public_waiting ON public.matches(expires_at)
    WHERE visibility = 'public' AND status = 'waiting' AND player2_id IS NULL;

CREATE FUNCTION public.create_waiting_room(p_host UUID, p_code TEXT, p_visibility TEXT)
RETURNS public.matches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_match public.matches; v_problem UUID;
BEGIN
    -- Serialize operations for one authenticated identity, including different rooms.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_host::text, 0));
    IF p_visibility IS NULL OR p_visibility NOT IN ('public', 'private')
       OR p_code IS NULL OR p_code !~ '^[A-Z0-9]{6}$' THEN
        RAISE EXCEPTION 'Invalid room settings';
    END IF;
    IF EXISTS (SELECT 1 FROM public.matches WHERE status <> 'finished'
               AND (player1_id = p_host OR player2_id = p_host)) THEN
        RAISE EXCEPTION 'You are already in a room';
    END IF;
    SELECT id INTO v_problem FROM public.problems ORDER BY random() LIMIT 1;
    IF v_problem IS NULL THEN RAISE EXCEPTION 'No problems available'; END IF;
    INSERT INTO public.matches(problem_id, player1_id, room_code, visibility,
                               match_time_limit_seconds, expires_at, host_available)
    VALUES(v_problem, p_host, p_code, p_visibility, 900, now() + interval '60 seconds', TRUE)
    RETURNING * INTO v_match;
    RETURN v_match;
END $$;

CREATE FUNCTION public.reserve_room_slot(p_player UUID, p_code TEXT, p_public_only BOOLEAN)
RETURNS public.matches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_match public.matches;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_player::text, 0));
    IF EXISTS (SELECT 1 FROM public.matches WHERE status <> 'finished'
               AND (player1_id = p_player OR player2_id = p_player)) THEN
        RAISE EXCEPTION 'You are already in a room';
    END IF;
    -- The conditional UPDATE takes a row lock and rechecks its predicate after
    -- a competing transaction commits. Exactly one contender claims the slot.
    UPDATE public.matches SET player2_id = p_player
    WHERE room_code = p_code AND status = 'waiting' AND player2_id IS NULL
      AND player1_id <> p_player AND host_available AND expires_at > now()
      AND (NOT p_public_only OR visibility = 'public')
    RETURNING * INTO v_match;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room is full or no longer available'; END IF;
    RETURN v_match;
END $$;

CREATE FUNCTION public.release_waiting_room(p_match UUID, p_player UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    UPDATE public.matches SET status = 'finished', end_reason = 'cancelled',
        ended_at = now(), host_available = FALSE
    WHERE id = p_match AND player1_id = p_player AND status = 'waiting';
    UPDATE public.matches SET player2_id = NULL
    WHERE id = p_match AND player2_id = p_player AND status = 'waiting';
END $$;

CREATE FUNCTION public.expire_waiting_rooms()
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    UPDATE public.matches SET status = 'finished', end_reason = 'cancelled',
        ended_at = now(), host_available = FALSE
    WHERE status = 'waiting' AND (expires_at IS NULL OR expires_at <= now());
$$;

-- Discovery goes through the authenticated Socket.IO backend, returning a
-- deliberate summary. Existing participant-only SELECT RLS remains intact.
REVOKE ALL ON FUNCTION public.create_waiting_room(UUID,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_room_slot(UUID,TEXT,BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_waiting_room(UUID,UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_waiting_rooms() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_waiting_room(UUID,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_room_slot(UUID,TEXT,BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_waiting_room(UUID,UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_waiting_rooms() TO service_role;
