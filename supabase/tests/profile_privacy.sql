BEGIN;
INSERT INTO auth.users(id, raw_user_meta_data) VALUES
  ('61000000-0000-0000-0000-000000000001', '{"username":"Profile_One"}'),
  ('61000000-0000-0000-0000-000000000002', '{"username":"Profile_Two"}');

DO $$
BEGIN
    BEGIN
        UPDATE public.profiles SET username = 'PROFILE_ONE' WHERE username = 'Profile_Two';
        RAISE EXCEPTION 'A case-insensitive duplicate was accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    IF has_column_privilege('authenticated','public.profiles','id','SELECT')
       OR has_column_privilege('authenticated','public.profiles','created_at','SELECT')
       OR NOT has_column_privilege('authenticated','public.profiles','rating','SELECT')
       OR has_function_privilege('anon','public.duel_my_profile()','EXECUTE') THEN
        RAISE EXCEPTION 'Profile column grants expose private fields or hide public rating';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000002',true);
DO $$ BEGIN
    IF (SELECT username FROM public.duel_my_profile()) IS DISTINCT FROM 'Profile_Two' THEN
        RAISE EXCEPTION 'Profile lookup did not scope to the authenticated player';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE username = 'Profile_One') THEN
        RAISE EXCEPTION 'Public profile fields are missing';
    END IF;
    BEGIN
        PERFORM id FROM public.profiles;
        RAISE EXCEPTION 'Authenticated role selected a private account ID';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;
RESET ROLE;
ROLLBACK;
