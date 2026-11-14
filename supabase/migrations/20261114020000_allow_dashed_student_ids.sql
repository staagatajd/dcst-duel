-- Allow VSU student and instructor email names with single dot, underscore, or dash separators.
CREATE OR REPLACE FUNCTION public.enforce_signup_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    normalized_email TEXT := pg_catalog.lower(pg_catalog.btrim(NEW.email));
BEGIN
    -- Existing accounts can keep signing in; only actual email changes are checked.
    IF TG_OP = 'UPDATE' THEN
        IF NEW.email IS NOT DISTINCT FROM OLD.email THEN
            RETURN NEW;
        END IF;
    END IF;

    IF normalized_email ~ '^[a-z0-9]+([._-][a-z0-9]+)*@vsu\.edu\.ph$'
       OR EXISTS (
           SELECT 1 FROM public.signup_email_allowlist AS allowed
           WHERE pg_catalog.lower(pg_catalog.btrim(allowed.email)) = normalized_email
       ) THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'Please use your VSU student email.';
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_signup_email()
    FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
