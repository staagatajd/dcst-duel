-- Run against a disposable local database after applying the migrations.
-- Every fixture and result is rolled back.
BEGIN;

INSERT INTO auth.users (id, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-000000000001', '{"username":"rating_test_one"}'),
    ('00000000-0000-0000-0000-000000000002', '{"username":"rating_test_two"}');

DO $$
DECLARE
    p1 UUID := '00000000-0000-0000-0000-000000000001';
    p2 UUID := '00000000-0000-0000-0000-000000000002';
    problem UUID;
    match UUID;
    result JSONB;
    r1 INT;
    r2 INT;
    delta INT;
BEGIN
    INSERT INTO public.problems (title, description, difficulty, time_limit_ms)
    VALUES ('Local rating test', 'Local fixture', 1, 1000) RETURNING id INTO problem;

    INSERT INTO public.matches (problem_id, player1_id, player2_id, status, match_time_limit_seconds)
    VALUES (problem, p1, p2, 'in_progress', 900) RETURNING id INTO match;
    result := public.finish_match(match, p1, FALSE, 'accepted', TRUE);
    SELECT rating INTO r1 FROM public.profiles WHERE id = p1;
    SELECT rating INTO r2 FROM public.profiles WHERE id = p2;
    IF r1 <> 1016 OR r2 <> 984 OR (result->>'player1_rating_change')::INT <> 16 THEN
        RAISE EXCEPTION 'Equal-rating accepted result failed';
    END IF;
    IF public.finish_match(match, p2, FALSE, 'accepted', TRUE) IS NOT NULL THEN
        RAISE EXCEPTION 'Duplicate finish was not ignored';
    END IF;
    IF (SELECT wins <> 1 OR rated_matches <> 1 FROM public.profiles WHERE id = p1)
       OR (SELECT losses <> 1 OR rated_matches <> 1 FROM public.profiles WHERE id = p2) THEN
        RAISE EXCEPTION 'Stats were missing or counted twice';
    END IF;

    -- Exercise the rating floor with either participant winning.
    FOR winner IN 1..2 LOOP
        UPDATE public.profiles SET rating = 5 WHERE id IN (p1, p2);
        INSERT INTO public.matches (problem_id, player1_id, player2_id, status, match_time_limit_seconds)
        VALUES (problem, p1, p2, 'in_progress', 900) RETURNING id INTO match;
        result := public.finish_match(match, CASE WHEN winner = 1 THEN p1 ELSE p2 END, FALSE, 'accepted', TRUE);
        SELECT rating INTO r1 FROM public.profiles WHERE id = p1;
        SELECT rating INTO r2 FROM public.profiles WHERE id = p2;
        IF r1 + r2 <> 10 OR least(r1, r2) <> 0
           OR (result->>'player1_rating_change')::INT <> r1 - 5
           OR (result->>'player2_rating_change')::INT <> r2 - 5 THEN
            RAISE EXCEPTION 'Rating floor or recorded delta failed';
        END IF;
    END LOOP;

    UPDATE public.profiles SET rating = 1000 WHERE id IN (p1, p2);
    INSERT INTO public.matches (problem_id, player1_id, player2_id, status, match_time_limit_seconds)
    VALUES (problem, p1, p2, 'in_progress', 900) RETURNING id INTO match;
    result := public.finish_match(match, NULL, TRUE, 'time_up', TRUE);
    IF (SELECT draws <> 1 OR rated_matches <> 4 FROM public.profiles WHERE id = p1)
       OR (SELECT draws <> 1 OR rated_matches <> 4 FROM public.profiles WHERE id = p2)
       OR (result->>'player1_rating_change')::INT <> 0 THEN
        RAISE EXCEPTION 'Rated draw failed';
    END IF;

    INSERT INTO public.matches (problem_id, player1_id, player2_id, status, match_time_limit_seconds)
    VALUES (problem, p1, p2, 'in_progress', 900) RETURNING id INTO match;
    result := public.finish_match(match, NULL, TRUE, 'cancelled', FALSE);
    IF (SELECT draws <> 1 OR rated_matches <> 4 OR rating <> 1000 FROM public.profiles WHERE id = p1)
       OR (result->>'player1_rating_change')::INT <> 0 THEN
        RAISE EXCEPTION 'Unrated cancellation changed stats';
    END IF;

    -- Draws preserve ratings, including unequal ratings in either player position.
    FOR higher_player IN 1..2 LOOP
        UPDATE public.profiles
        SET rating = CASE WHEN (higher_player = 1 AND id = p1) OR (higher_player = 2 AND id = p2)
            THEN 1200 ELSE 1000 END
        WHERE id IN (p1, p2);
        FOR draw_number IN 1..4 LOOP
            INSERT INTO public.matches (problem_id, player1_id, player2_id, status, match_time_limit_seconds)
            VALUES (problem, p1, p2, 'in_progress', 900) RETURNING id INTO match;
            result := public.finish_match(match, NULL, TRUE, 'time_up', TRUE);
            delta := (result->>'player1_rating_change')::INT;
            SELECT rating INTO r1 FROM public.profiles WHERE id = p1;
            SELECT rating INTO r2 FROM public.profiles WHERE id = p2;
            IF delta <> 0 OR (result->>'player2_rating_change')::INT <> 0
               OR r1 <> (CASE WHEN higher_player = 1 THEN 1200 ELSE 1000 END)
               OR r2 <> (CASE WHEN higher_player = 2 THEN 1200 ELSE 1000 END) THEN
                RAISE EXCEPTION 'A draw changed a rating';
            END IF;
        END LOOP;
    END LOOP;

    IF has_function_privilege('authenticated', 'public.finish_match(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.finish_match(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.finish_match(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
       OR has_column_privilege('authenticated', 'public.profiles', 'rating', 'UPDATE') THEN
        RAISE EXCEPTION 'Rating permissions failed';
    END IF;
    RAISE NOTICE 'Rating, stats, idempotency, draw, cancellation, and permission checks passed';
END;
$$;

ROLLBACK;
