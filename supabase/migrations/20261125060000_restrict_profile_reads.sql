-- Run the same read-only query before deployment to find existing case collisions.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.profiles GROUP BY lower(username) HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Case-insensitive usernames conflict. Resolve duplicate usernames before applying this migration.';
    END IF;
END $$;

CREATE UNIQUE INDEX profiles_username_key_lower ON public.profiles (lower(username));

REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
REVOKE SELECT (id, created_at, draws, rated_matches) ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (username, rating, wins, losses) ON public.profiles TO authenticated;

CREATE FUNCTION public.duel_my_profile()
RETURNS TABLE (username TEXT, rating INTEGER, wins INTEGER, losses INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT p.username, p.rating, p.wins, p.losses
    FROM public.profiles AS p
    WHERE p.id = auth.uid()
$$;

REVOKE ALL ON FUNCTION public.duel_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duel_my_profile() TO authenticated;
