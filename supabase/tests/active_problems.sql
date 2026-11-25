BEGIN;
DO $$
DECLARE
    host_id UUID := '50000000-0000-0000-0000-000000000001';
    retired_id UUID := 'c3bb1607-5713-4796-a789-cde5758a84bd';
    active_id UUID;
    saved public.matches;
    rejection TEXT;
    mode TEXT;
    i INT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.problems WHERE id = retired_id AND NOT is_active) THEN
        RAISE EXCEPTION 'Migration did not retire the historical problem';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.problem_test_cases WHERE problem_id = retired_id AND NOT is_sample)
       OR NOT EXISTS (SELECT 1 FROM public.matches
                      WHERE id = '50000000-0000-0000-0000-000000000002'
                        AND problem_id = retired_id AND status = 'finished') THEN
        RAISE EXCEPTION 'Retirement removed historical matches or hidden tests';
    END IF;

    INSERT INTO public.problems(title, description, difficulty, time_limit_ms)
    VALUES ('Active selection fixture', 'Test', 1, 1000) RETURNING id INTO active_id;
    IF NOT (SELECT is_active FROM public.problems WHERE id = active_id) THEN
        RAISE EXCEPTION 'New problems must default to active';
    END IF;
    UPDATE public.problems SET is_active = FALSE WHERE id <> active_id;

    FOREACH mode IN ARRAY ARRAY['public', 'private'] LOOP
        FOR i IN 1..20 LOOP
            saved := public.create_waiting_room(host_id, 'ACTIVE', mode);
            IF saved.problem_id IS NOT NULL THEN
                RAISE EXCEPTION 'Waiting reservation revealed a problem';
            END IF;
            PERFORM public.release_waiting_room(saved.id, host_id);
        END LOOP;
    END LOOP;

    UPDATE public.problems SET is_active = FALSE WHERE id = active_id;
    FOREACH mode IN ARRAY ARRAY['public', 'private'] LOOP
        rejection := NULL;
        BEGIN
            PERFORM public.create_waiting_room(host_id, 'EMPTYA', mode);
        EXCEPTION WHEN raise_exception THEN
            GET STACKED DIAGNOSTICS rejection = MESSAGE_TEXT;
        END;
        IF rejection IS DISTINCT FROM 'No problems available' THEN
            RAISE EXCEPTION 'Empty active pool gave unexpected result: %', rejection;
        END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.matches WHERE room_code = 'EMPTYA') THEN
        RAISE EXCEPTION 'Empty active pool left a room reservation';
    END IF;
END $$;
ROLLBACK;
