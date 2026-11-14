-- Preserve historical matches and tests while removing this problem from selection.
ALTER TABLE public.problems
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE public.problems
SET is_active = FALSE
WHERE id = 'c3bb1607-5713-4796-a789-cde5758a84bd'::uuid
  AND title = 'Even or Odd';

CREATE OR REPLACE FUNCTION public.create_waiting_room(p_host UUID, p_code TEXT, p_visibility TEXT)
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
    SELECT id INTO v_problem FROM public.problems WHERE is_active = TRUE ORDER BY random() LIMIT 1;
    IF v_problem IS NULL THEN RAISE EXCEPTION 'No problems available'; END IF;
    INSERT INTO public.matches(problem_id, player1_id, room_code, visibility,
                               match_time_limit_seconds, expires_at, host_available)
    VALUES(v_problem, p_host, p_code, p_visibility, 900, now() + interval '60 seconds', TRUE)
    RETURNING * INTO v_match;
    RETURN v_match;
END $$;
