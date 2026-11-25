ALTER TABLE public.matches
    ADD COLUMN is_rated BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN early_cancelled_by UUID REFERENCES public.profiles(id),
    ADD COLUMN early_cancelled_at TIMESTAMPTZ;

UPDATE public.matches AS m SET is_rated = TRUE
WHERE m.status = 'finished' AND (
    m.end_reason IN ('accepted', 'forfeit')
    OR (m.end_reason = 'time_up' AND (
        m.winner_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.submissions AS s WHERE s.match_id = m.id AND s.passed_tests > 0)
    ))
);

CREATE INDEX matches_early_cancel_lookup
    ON public.matches(early_cancelled_by, early_cancelled_at) WHERE early_cancelled_by IS NOT NULL;
CREATE INDEX matches_rated_player_pair
    ON public.matches(player1_id, player2_id) WHERE is_rated;

CREATE FUNCTION public.claim_early_duel_cancel(
    p_match_id UUID, p_player_id UUID, p_requested_at TIMESTAMPTZ
)
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    match_row public.matches%ROWTYPE;
BEGIN
    SELECT * INTO match_row FROM public.matches WHERE id = p_match_id FOR UPDATE;
    IF match_row.early_cancelled_by = p_player_id THEN RETURN TRUE; END IF;
    IF NOT FOUND OR match_row.status <> 'in_progress' OR match_row.early_cancelled_by IS NOT NULL
        OR p_player_id IS DISTINCT FROM match_row.player1_id
           AND p_player_id IS DISTINCT FROM match_row.player2_id
        OR p_requested_at IS NULL OR match_row.started_at IS NULL
        OR p_requested_at < match_row.started_at
        OR p_requested_at >= match_row.started_at + INTERVAL '1 minute'
    THEN RETURN FALSE; END IF;

    PERFORM 1 FROM public.profiles WHERE id = p_player_id FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM public.matches
        WHERE early_cancelled_by = p_player_id
          AND early_cancelled_at > p_requested_at - INTERVAL '24 hours'
    ) THEN RETURN FALSE; END IF;

    UPDATE public.matches SET early_cancelled_by = p_player_id, early_cancelled_at = p_requested_at
    WHERE id = p_match_id;
    RETURN TRUE;
END $$;

ALTER FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) RENAME TO apply_duel_rating;
CREATE FUNCTION public.finish_match(
    p_match_id UUID, p_winner_id UUID, p_is_draw BOOLEAN, p_end_reason TEXT, p_rated BOOLEAN
)
RETURNS JSONB LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    v_result JSONB;
    v_rated BOOLEAN := p_rated IS TRUE;
BEGIN
    PERFORM 1 FROM public.matches WHERE id = p_match_id FOR UPDATE;
    IF p_end_reason = 'forfeit' AND v_rated THEN
        SELECT EXISTS (
            SELECT 1 FROM public.submissions AS s
            WHERE s.match_id = p_match_id AND s.player_id = p_winner_id
        ) INTO v_rated;
    END IF;
    v_result := public.apply_duel_rating(p_match_id, p_winner_id, p_is_draw, p_end_reason, v_rated);
    IF v_result IS NOT NULL THEN
        UPDATE public.matches SET is_rated = v_rated WHERE id = p_match_id;
    END IF;
    RETURN v_result;
END $$;

CREATE FUNCTION public.duel_leaderboard()
RETURNS TABLE (
    username TEXT, rating INTEGER, wins INTEGER, losses INTEGER,
    placement_matches BIGINT, placement_opponents BIGINT, is_current BOOLEAN, rank BIGINT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH pairs AS (
        SELECT least(m.player1_id, m.player2_id) AS first_id,
               greatest(m.player1_id, m.player2_id) AS second_id,
               count(*) AS match_count
        FROM public.matches AS m
        WHERE m.is_rated AND m.player2_id IS NOT NULL
        GROUP BY 1, 2
    ), entries AS (
        SELECT first_id AS player_id, match_count FROM pairs
        UNION ALL
        SELECT second_id, match_count FROM pairs
    ), placement AS (
        SELECT player_id, sum(least(match_count, 2))::bigint AS matches, count(*) AS opponents
        FROM entries GROUP BY player_id
    ), ranked AS (
        SELECT p.id, row_number() OVER (ORDER BY p.rating DESC, p.wins DESC, p.id) AS position
        FROM public.profiles AS p JOIN placement AS s ON s.player_id = p.id
        WHERE s.matches >= 3 AND s.opponents >= 2
        ORDER BY position LIMIT 50
    )
    SELECT p.username, p.rating, p.wins, p.losses, coalesce(s.matches, 0), coalesce(s.opponents, 0),
           p.id = auth.uid(), r.position
    FROM public.profiles AS p
    LEFT JOIN placement AS s ON p.id = s.player_id
    LEFT JOIN ranked AS r ON p.id = r.id
    WHERE auth.uid() IS NOT NULL AND (r.id IS NOT NULL OR p.id = auth.uid())
    ORDER BY r.position NULLS LAST
$$;

REVOKE ALL ON FUNCTION public.claim_early_duel_cancel(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.duel_leaderboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_early_duel_cancel(UUID, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.duel_leaderboard() TO authenticated;
