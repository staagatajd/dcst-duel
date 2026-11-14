-- Only database administrators manage these exceptions; never expose them to clients.
CREATE TABLE public.signup_email_allowlist (
    email TEXT PRIMARY KEY CHECK (pg_catalog.btrim(email) <> '')
);

ALTER TABLE public.signup_email_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_email_allowlist
    FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE FUNCTION public.enforce_signup_email()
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

    IF normalized_email ~ '^[0-9]+@vsu\.edu\.ph$'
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

CREATE TRIGGER enforce_signup_email
    BEFORE INSERT OR UPDATE OF email ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.enforce_signup_email();
