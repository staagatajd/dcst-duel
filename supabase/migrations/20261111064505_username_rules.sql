ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_username_format
    CHECK (username ~ '^[A-Za-z0-9_]{3,20}$') NOT VALID;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, username)
    VALUES (
        NEW.id,
        CASE
            WHEN NEW.raw_user_meta_data ->> 'username' ~ '^[A-Za-z0-9_]{3,20}$'
                THEN NEW.raw_user_meta_data ->> 'username'
            -- Keep generated usernames within the same 20-character limit.
            ELSE 'user_' || LEFT(REPLACE(NEW.id::TEXT, '-', ''), 15)
        END
    );

    RETURN NEW;
END;
$$;
