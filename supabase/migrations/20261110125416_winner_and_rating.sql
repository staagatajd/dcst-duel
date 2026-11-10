-- Add rating and match statistics columns to profiles.
-- Clients may still update only their username; these columns are not client-writable.
ALTER TABLE public.profiles
    ADD COLUMN rating INT NOT NULL DEFAULT 1000 CHECK (rating >= 0),
    ADD COLUMN rated_matches INT NOT NULL DEFAULT 0,
    ADD COLUMN draws INT NOT NULL DEFAULT 0;

-- Add outcome and rating tracking columns to matches.
ALTER TABLE public.matches
    ADD COLUMN end_reason TEXT CHECK (end_reason IN ('accepted', 'time_up', 'forfeit', 'cancelled')),
    ADD COLUMN is_draw BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN player1_rating_change INT,
    ADD COLUMN player2_rating_change INT,
    ADD COLUMN player1_rating_after INT,
    ADD COLUMN player2_rating_after INT;

-- Function to conclude a match, update player statistics/Elo ratings, and record the final result.
CREATE OR REPLACE FUNCTION public.finish_match(
    p_match_id UUID,
    p_winner_id UUID,
    p_is_draw BOOLEAN,
    p_end_reason TEXT,
    p_rated BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_player1_id UUID;
    v_player2_id UUID;
    v_status TEXT;
    v_winner_id UUID;
    v_r1 INT;
    v_r2 INT;
    v_score1 NUMERIC;
    v_expected1 NUMERIC;
    v_change1 INT;
    v_change2 INT;
    v_r1_after INT;
    v_r2_after INT;
BEGIN
    -- 1. Lock the match row for update. If missing or not in_progress, return null and do nothing.
    SELECT player1_id, player2_id, status::TEXT
    INTO v_player1_id, v_player2_id, v_status
    FROM public.matches
    WHERE id = p_match_id
    FOR UPDATE;

    IF NOT FOUND OR v_status <> 'in_progress' THEN
        RETURN NULL;
    END IF;

    -- 2. Validate parameters.
    IF p_end_reason IS NULL OR p_end_reason NOT IN ('accepted', 'time_up', 'forfeit', 'cancelled') THEN
        RAISE EXCEPTION 'Invalid end_reason: %. Allowed values are accepted, time_up, forfeit, cancelled.', p_end_reason;
    END IF;

    IF p_is_draw IS NULL THEN
        RAISE EXCEPTION 'p_is_draw cannot be null.';
    END IF;

    IF NOT p_is_draw THEN
        IF p_winner_id IS NULL OR (p_winner_id <> v_player1_id AND p_winner_id <> v_player2_id) THEN
            RAISE EXCEPTION 'p_winner_id (%) must be either player1_id (%) or player2_id (%).', p_winner_id, v_player1_id, v_player2_id;
        END IF;
        v_winner_id := p_winner_id;
    ELSE
        -- For a draw, winner_id is null.
        v_winner_id := NULL;
    END IF;

    -- 3. Calculate rating changes and update player profiles if the match is rated.
    IF p_rated IS TRUE THEN
        IF v_player2_id IS NULL THEN
            RAISE EXCEPTION 'Cannot rate match % without a second player.', p_match_id;
        END IF;

        -- Lock both profile rows in a deterministic order by UUID to prevent deadlocks.
        IF v_player1_id < v_player2_id THEN
            SELECT rating INTO v_r1 FROM public.profiles WHERE id = v_player1_id FOR UPDATE;
            SELECT rating INTO v_r2 FROM public.profiles WHERE id = v_player2_id FOR UPDATE;
        ELSE
            SELECT rating INTO v_r2 FROM public.profiles WHERE id = v_player2_id FOR UPDATE;
            SELECT rating INTO v_r1 FROM public.profiles WHERE id = v_player1_id FOR UPDATE;
        END IF;

        IF v_r1 IS NULL OR v_r2 IS NULL THEN
            RAISE EXCEPTION 'Participant profiles were not found.';
        END IF;

        -- Determine score for player 1.
        IF p_is_draw THEN
            v_score1 := 0.5;
        ELSIF p_winner_id = v_player1_id THEN
            v_score1 := 1.0;
        ELSE
            v_score1 := 0.0;
        END IF;

        -- Elo calculation with K = 32.
        v_expected1 := 1.0 / (1.0 + power(10.0, (v_r2 - v_r1)::NUMERIC / 400.0));
        v_change1 := round(32.0 * (v_score1 - v_expected1))::INT;
        v_change2 := -v_change1;

        -- Ratings must never drop below 0.
        v_r1_after := greatest(0, v_r1 + v_change1);
        v_r2_after := greatest(0, v_r2 + v_change2);

        -- Update Player 1 profile statistics and rating.
        UPDATE public.profiles
        SET rating = v_r1_after,
            rated_matches = rated_matches + 1,
            wins = wins + CASE WHEN NOT p_is_draw AND p_winner_id = v_player1_id THEN 1 ELSE 0 END,
            losses = losses + CASE WHEN NOT p_is_draw AND p_winner_id <> v_player1_id THEN 1 ELSE 0 END,
            draws = draws + CASE WHEN p_is_draw THEN 1 ELSE 0 END
        WHERE id = v_player1_id;

        -- Update Player 2 profile statistics and rating.
        UPDATE public.profiles
        SET rating = v_r2_after,
            rated_matches = rated_matches + 1,
            wins = wins + CASE WHEN NOT p_is_draw AND p_winner_id = v_player2_id THEN 1 ELSE 0 END,
            losses = losses + CASE WHEN NOT p_is_draw AND p_winner_id <> v_player2_id THEN 1 ELSE 0 END,
            draws = draws + CASE WHEN p_is_draw THEN 1 ELSE 0 END
        WHERE id = v_player2_id;
    ELSE
        -- For unrated matches, do not change profiles. Rating changes are 0 and rating_after is the current rating.
        SELECT rating INTO v_r1 FROM public.profiles WHERE id = v_player1_id;
        IF v_player2_id IS NOT NULL THEN
            SELECT rating INTO v_r2 FROM public.profiles WHERE id = v_player2_id;
        ELSE
            v_r2 := NULL;
        END IF;

        IF v_r1 IS NULL OR (v_player2_id IS NOT NULL AND v_r2 IS NULL) THEN
            RAISE EXCEPTION 'Participant profiles were not found.';
        END IF;

        v_change1 := 0;
        v_change2 := 0;
        v_r1_after := v_r1;
        v_r2_after := v_r2;
    END IF;

    -- 4. Update the match to finished status with result and rating details.
    UPDATE public.matches
    SET status = 'finished',
        winner_id = v_winner_id,
        is_draw = p_is_draw,
        end_reason = p_end_reason,
        ended_at = now(),
        player1_rating_change = v_change1,
        player2_rating_change = v_change2,
        player1_rating_after = v_r1_after,
        player2_rating_after = v_r2_after
    WHERE id = p_match_id;

    -- 5. Return result details as JSON.
    RETURN jsonb_build_object(
        'winner_id', v_winner_id,
        'is_draw', p_is_draw,
        'end_reason', p_end_reason,
        'player1_id', v_player1_id,
        'player2_id', v_player2_id,
        'player1_rating_change', v_change1,
        'player2_rating_change', v_change2,
        'player1_rating_after', v_r1_after,
        'player2_rating_after', v_r2_after
    );
END;
$$;

-- Restrict function execution: only the trusted backend service role may finish matches.
REVOKE EXECUTE ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) FROM anon;
REVOKE EXECUTE ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.finish_match(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) TO service_role;
