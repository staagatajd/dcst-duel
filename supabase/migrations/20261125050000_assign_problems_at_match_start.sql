ALTER TABLE public.matches ALTER COLUMN problem_id DROP NOT NULL;
UPDATE public.matches SET problem_id = NULL WHERE status = 'waiting';
ALTER TABLE public.matches ADD CONSTRAINT started_match_has_problem
    CHECK (status <> 'in_progress' OR problem_id IS NOT NULL);

CREATE OR REPLACE FUNCTION public.create_waiting_room(p_host UUID, p_code TEXT, p_visibility TEXT)
RETURNS public.matches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_match public.matches;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_host::text, 0));
    IF p_visibility IS NULL OR p_visibility NOT IN ('public', 'private')
       OR p_code IS NULL OR p_code !~ '^[A-Z0-9]{6}$' THEN
        RAISE EXCEPTION 'Invalid room settings';
    END IF;
    IF EXISTS (SELECT 1 FROM public.matches WHERE status <> 'finished'
               AND (player1_id = p_host OR player2_id = p_host)) THEN
        RAISE EXCEPTION 'You are already in a room';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.problems WHERE is_active) THEN
        RAISE EXCEPTION 'No problems available';
    END IF;
    INSERT INTO public.matches(player1_id, room_code, visibility,
                               match_time_limit_seconds, expires_at, host_available)
    VALUES(p_host, p_code, p_visibility, 900, now() + INTERVAL '60 seconds', TRUE)
    RETURNING * INTO v_match;
    RETURN v_match;
END $$;
