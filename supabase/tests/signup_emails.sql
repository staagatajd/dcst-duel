-- Run only against the disposable local database; every fixture is rolled back.
BEGIN;

INSERT INTO public.signup_email_allowlist(email)
VALUES ('Demo.Test@Example.com'), ('legacy@example.com');

DO $$
DECLARE role_name TEXT;
BEGIN
    IF NOT (SELECT relrowsecurity FROM pg_class
            WHERE oid = 'public.signup_email_allowlist'::regclass) THEN
        RAISE EXCEPTION 'Allowlist RLS is disabled';
    END IF;
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] LOOP
        IF has_table_privilege(role_name, 'public.signup_email_allowlist',
                               'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
           OR has_function_privilege(role_name, 'public.enforce_signup_email()', 'EXECUTE') THEN
            RAISE EXCEPTION '% can access the private allowlist or call its trigger function', role_name;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_proc
                   WHERE oid = 'public.enforce_signup_email()'::regprocedure
                     AND prosecdef AND 'search_path=""' = ANY(proconfig)) THEN
        RAISE EXCEPTION 'Email enforcement lacks a fixed search_path or SECURITY DEFINER';
    END IF;
END $$;

-- Auth has no allowlist privileges. The SECURITY DEFINER trigger must still work.
SET LOCAL ROLE supabase_auth_admin;
DO $$
DECLARE
    sample RECORD;
    user_id UUID;
    rejected BOOLEAN;
    rejection_message TEXT;
    sequence INT := 0;
BEGIN
    FOR sample IN SELECT * FROM (VALUES
        ('24-1-01798@vsu.edu.ph', TRUE),
        ('2300123@vsu.edu.ph', TRUE),
        ('24-1-01798@VSU.EDU.PH', TRUE),
        ('juan.delacruz@vsu.edu.ph', TRUE),
        ('JUAN.DelaCruz@VSU.EDU.PH', TRUE),
        ('a_b-c@vsu.edu.ph', TRUE),
        (' 2300124@VSU.EDU.PH ', TRUE),
        ('name@gmail.com', FALSE),
        ('juan@evilvsu.edu.ph', FALSE),
        ('juan@vsu.edu.ph.fake.com', FALSE),
        ('juan@students.vsu.edu.ph', FALSE),
        ('juan+test@vsu.edu.ph', FALSE),
        ('-juan@vsu.edu.ph', FALSE),
        ('juan.@vsu.edu.ph', FALSE),
        ('ju..an@vsu.edu.ph', FALSE),
        ('24-1-01798@evilvsu.edu.ph', FALSE),
        ('24-1-01798@vsu.edu.ph.fake.com', FALSE),
        ('-24-1@vsu.edu.ph', FALSE),
        ('24--1@vsu.edu.ph', FALSE),
        ('24-@vsu.edu.ph', FALSE),
        ('2300123@evilvsu.edu.ph', FALSE),
        ('2300123@vsu.edu.ph.fake.com', FALSE),
        ('name@vsu.edu.ph', TRUE),
        ('2300123+demo@vsu.edu.ph', FALSE),
        ('@vsu.edu.ph', FALSE),
        ('demo.test@EXAMPLE.COM', TRUE),
        ('not.allowlisted@example.com', FALSE),
        ('', FALSE),
        (NULL, FALSE)
    ) AS cases(email, allowed) LOOP
        sequence := sequence + 1;
        user_id := gen_random_uuid();
        rejected := FALSE;
        BEGIN
            INSERT INTO auth.users(id, email, raw_user_meta_data)
            VALUES (user_id, sample.email, jsonb_build_object('username', 'email_test_' || sequence));
        EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS rejection_message = MESSAGE_TEXT;
            IF rejection_message <> 'Please use your VSU student email.' THEN
                RAISE EXCEPTION 'Unexpected rejection: %', rejection_message;
            END IF;
            rejected := TRUE;
        END;
        IF rejected = sample.allowed THEN
            RAISE EXCEPTION 'Incorrect signup decision for %', sample.email;
        END IF;
        IF rejected AND EXISTS (SELECT 1 FROM auth.users WHERE id = user_id) THEN
            RAISE EXCEPTION 'Rejected signup left an account';
        END IF;
    END LOOP;

    SELECT id INTO user_id FROM auth.users WHERE email = '2300123@vsu.edu.ph';
    rejected := FALSE;
    BEGIN
        UPDATE auth.users SET email = 'changed@gmail.com' WHERE id = user_id;
    EXCEPTION WHEN check_violation THEN rejected := TRUE;
    END;
    IF NOT rejected OR (SELECT email FROM auth.users WHERE id = user_id) <> '2300123@vsu.edu.ph' THEN
        RAISE EXCEPTION 'VSU account changed to a non-VSU email';
    END IF;
    UPDATE auth.users SET email = '24-1-01800@VSU.EDU.PH' WHERE id = user_id;
    rejected := FALSE;
    BEGIN
        UPDATE auth.users SET email = '24--1@vsu.edu.ph' WHERE id = user_id;
    EXCEPTION WHEN check_violation THEN rejected := TRUE;
    END;
    IF NOT rejected OR (SELECT email FROM auth.users WHERE id = user_id) <> '24-1-01800@VSU.EDU.PH' THEN
        RAISE EXCEPTION 'VSU account changed to a malformed student ID';
    END IF;
    UPDATE auth.users SET email = 'JUAN.DelaCruz@VSU.EDU.PH' WHERE id = user_id;
    rejected := FALSE;
    BEGIN
        UPDATE auth.users SET email = 'ju..an@vsu.edu.ph' WHERE id = user_id;
    EXCEPTION WHEN check_violation THEN rejected := TRUE;
    END;
    IF NOT rejected OR (SELECT email FROM auth.users WHERE id = user_id) <> 'JUAN.DelaCruz@VSU.EDU.PH' THEN
        RAISE EXCEPTION 'Instructor account changed to a malformed email';
    END IF;
    UPDATE auth.users SET email = 'DEMO.TEST@example.com' WHERE id = user_id;

    -- Model a pre-existing non-VSU account, then remove its current exception.
    INSERT INTO auth.users(id, email, raw_user_meta_data)
    VALUES ('30000000-0000-0000-0000-000000000001', 'legacy@example.com', '{"username":"legacy_email_test"}');
END $$;
RESET ROLE;
DELETE FROM public.signup_email_allowlist WHERE email = 'legacy@example.com';

SET LOCAL ROLE supabase_auth_admin;
DO $$
DECLARE rejected BOOLEAN := FALSE;
BEGIN
    -- Session/profile maintenance and unchanged-email writes must not block old accounts.
    UPDATE auth.users SET raw_user_meta_data = '{"username":"legacy_email_test"}'
    WHERE email = 'legacy@example.com';
    UPDATE auth.users SET email = email WHERE email = 'legacy@example.com';
    BEGIN
        UPDATE auth.users SET email = 'another@gmail.com' WHERE email = 'legacy@example.com';
    EXCEPTION WHEN check_violation THEN rejected := TRUE;
    END;
    IF NOT rejected OR NOT EXISTS (SELECT 1 FROM auth.users WHERE email = 'legacy@example.com') THEN
        RAISE EXCEPTION 'Legacy account was lost or bypassed email-change enforcement';
    END IF;
END $$;
RESET ROLE;

-- RLS still protects the table if SELECT/INSERT privileges are accidentally granted.
GRANT SELECT, INSERT ON public.signup_email_allowlist TO authenticated;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.signup_email_allowlist) THEN
        RAISE EXCEPTION 'An ordinary user can read allowlist entries';
    END IF;
    BEGIN
        INSERT INTO public.signup_email_allowlist(email) VALUES ('attacker@example.com');
        RAISE EXCEPTION 'An ordinary user edited the allowlist';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;
RESET ROLE;
ROLLBACK;
