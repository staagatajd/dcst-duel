-- Create enums for match status and supported programming languages.
CREATE TYPE public.match_status AS ENUM (
    'waiting',
    'in_progress',
    'finished'
);

CREATE TYPE public.submission_language AS ENUM (
    'c',
    'cpp',
    'java',
    'python'
);

-- Store each user's profile and arena statistics.
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    username TEXT UNIQUE NOT NULL,
    wins INT NOT NULL DEFAULT 0,
    losses INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Store programming problems and their difficulty.
CREATE TABLE public.problems (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    difficulty SMALLINT NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
    time_limit_ms INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Store public sample tests and private hidden tests.
CREATE TABLE public.problem_test_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    problem_id UUID NOT NULL
        REFERENCES public.problems(id) ON DELETE CASCADE,
    input TEXT NOT NULL,
    expected_output TEXT NOT NULL,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE
);

-- Store matches, including room codes for joining.
-- Player two remains empty until another player joins.
CREATE TABLE public.matches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    problem_id UUID NOT NULL
        REFERENCES public.problems(id),
    player1_id UUID NOT NULL
        REFERENCES public.profiles(id),
    player2_id UUID
        REFERENCES public.profiles(id),
    room_code TEXT UNIQUE,
    status public.match_status NOT NULL DEFAULT 'waiting',
    winner_id UUID
        REFERENCES public.profiles(id),
    match_time_limit_seconds INT NOT NULL,
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ
);

-- Store each player's code submissions for a match.
CREATE TABLE public.submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id UUID NOT NULL
        REFERENCES public.matches(id) ON DELETE CASCADE,
    player_id UUID NOT NULL
        REFERENCES public.profiles(id),
    language public.submission_language NOT NULL,
    source_code TEXT NOT NULL,
    passed_tests INT NOT NULL DEFAULT 0,
    total_tests INT NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add indexes for common filters and lookups.
CREATE INDEX idx_problem_test_cases_problem_id
    ON public.problem_test_cases(problem_id);

CREATE INDEX idx_matches_problem_id
    ON public.matches(problem_id);

CREATE INDEX idx_matches_player1_id
    ON public.matches(player1_id);

CREATE INDEX idx_matches_player2_id
    ON public.matches(player2_id);

CREATE INDEX idx_matches_winner_id
    ON public.matches(winner_id);

CREATE INDEX idx_matches_status
    ON public.matches(status);

CREATE INDEX idx_submissions_match_id
    ON public.submissions(match_id);

CREATE INDEX idx_submissions_player_id
    ON public.submissions(player_id);

CREATE INDEX idx_submissions_created_at
    ON public.submissions(created_at);

-- Enable Row Level Security on every table.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.problems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.problem_test_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

-- Allow logged-in users to read all profiles.
CREATE POLICY "Authenticated users can read profiles"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (TRUE);

-- Allow users to update only their own profiles.
CREATE POLICY "Users can update their own profile"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

-- Allow logged-in users to read all problems.
CREATE POLICY "Authenticated users can read problems"
    ON public.problems
    FOR SELECT
    TO authenticated
    USING (TRUE);

-- Allow logged-in users to read sample tests only.
-- Hidden tests cannot be read through client queries.
CREATE POLICY "Authenticated users can read sample tests"
    ON public.problem_test_cases
    FOR SELECT
    TO authenticated
    USING (is_sample = TRUE);

-- Allow players to read only matches they participate in.
CREATE POLICY "Players can read their own matches"
    ON public.matches
    FOR SELECT
    TO authenticated
    USING (
        (SELECT auth.uid()) = player1_id
        OR (SELECT auth.uid()) = player2_id
    );

-- Allow players to read only their own submissions.
CREATE POLICY "Players can read their own submissions"
    ON public.submissions
    FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = player_id);

-- No client write policies are created for matches or submissions.
-- Only the trusted backend should write using the service role key.
-- No client write policies are created for problems or test cases.

-- Create a profile automatically when a user signs up.
CREATE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, username)
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(NEW.raw_user_meta_data ->> 'username', ''),
            'user_' || REPLACE(NEW.id::TEXT, '-', '')
        )
    );

    RETURN NEW;
END;
$$;

-- Run profile creation after a new authentication user is inserted.
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- Prevent clients from calling the trigger function directly.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;
-- Players may only change their username, not their wins or losses.
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (username) ON public.profiles TO authenticated;