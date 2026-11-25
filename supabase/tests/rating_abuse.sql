BEGIN;
DO $$
DECLARE
    host UUID := gen_random_uuid();
    guest UUID := gen_random_uuid();
    other_guest UUID := gen_random_uuid();
    problem UUID := gen_random_uuid();
    first_match UUID := gen_random_uuid();
    second_match UUID := gen_random_uuid();
BEGIN
    INSERT INTO auth.users(id, raw_user_meta_data) VALUES
        (host, '{"username":"rating_host"}'), (guest, '{"username":"rating_guest"}'),
        (other_guest, '{"username":"rating_other"}');
    INSERT INTO public.problems(id, title, description, difficulty, time_limit_ms)
    VALUES (problem, 'Rating test', 'Test', 1, 1000);
    INSERT INTO public.matches(id, problem_id, player1_id, player2_id, status, match_time_limit_seconds, started_at)
    VALUES (first_match, problem, host, guest, 'in_progress', 900, now()),
           (second_match, problem, host, other_guest, 'in_progress', 900, now());
    IF NOT public.claim_early_duel_cancel(first_match, host, now())
       OR NOT public.claim_early_duel_cancel(first_match, host, now())
       OR public.claim_early_duel_cancel(second_match, host, now()) THEN
        RAISE EXCEPTION 'Early cancellation allowance or retry is incorrect';
    END IF;
    PERFORM public.finish_match(second_match, other_guest, FALSE, 'forfeit', TRUE);
    IF (SELECT rating FROM public.profiles WHERE id = other_guest) <> 1000 THEN
        RAISE EXCEPTION 'Forfeit win without a verdict changed rating';
    END IF;

    INSERT INTO public.matches(problem_id, player1_id, player2_id, status, match_time_limit_seconds, is_rated)
    SELECT problem, host, guest, 'finished', 900, TRUE FROM generate_series(1, 4);
    PERFORM set_config('request.jwt.claim.sub', host::text, TRUE);
    IF NOT EXISTS (SELECT 1 FROM public.duel_leaderboard()
        WHERE is_current AND placement_matches = 2 AND placement_opponents = 1 AND rank IS NULL) THEN
        RAISE EXCEPTION 'One opponent filled the placement requirement';
    END IF;
    INSERT INTO public.matches(problem_id, player1_id, player2_id, status, match_time_limit_seconds, is_rated)
    VALUES (problem, other_guest, host, 'finished', 900, TRUE);
    IF NOT EXISTS (SELECT 1 FROM public.duel_leaderboard()
        WHERE is_current AND placement_matches = 3 AND placement_opponents = 2 AND rank IS NOT NULL) THEN
        RAISE EXCEPTION 'Two opponents and three eligible matches did not qualify';
    END IF;
END $$;
ROLLBACK;
