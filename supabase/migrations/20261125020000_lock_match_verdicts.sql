ALTER TABLE public.matches ADD COLUMN verdicts_closed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.submissions
    ADD COLUMN verdict_received_at TIMESTAMPTZ,
    ADD COLUMN verdict_sequence INTEGER;

CREATE FUNCTION public.record_match_verdict(
    p_match_id UUID, p_player_id UUID, p_language public.submission_language,
    p_source_code TEXT, p_passed_tests INTEGER, p_total_tests INTEGER,
    p_status TEXT, p_judged_at TIMESTAMPTZ, p_sequence INTEGER
)
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.matches
    WHERE id = p_match_id AND status = 'in_progress' AND NOT verdicts_closed
      AND p_player_id IN (player1_id, player2_id)
      AND p_judged_at < started_at + match_time_limit_seconds * INTERVAL '1 second'
    FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;

    INSERT INTO public.submissions (
        match_id, player_id, language, source_code, passed_tests, total_tests,
        status, verdict_received_at, verdict_sequence
    ) VALUES (
        p_match_id, p_player_id, p_language, p_source_code, p_passed_tests,
        p_total_tests, p_status, p_judged_at, p_sequence
    );
    RETURN TRUE;
END $$;

CREATE FUNCTION public.lock_match_verdicts(p_match_id UUID)
RETURNS TABLE (player_id UUID, passed_tests INTEGER, total_tests INTEGER, status TEXT)
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.matches WHERE id = p_match_id FOR UPDATE;
    UPDATE public.matches SET verdicts_closed = TRUE
    WHERE id = p_match_id AND NOT verdicts_closed;

    RETURN QUERY SELECT s.player_id, s.passed_tests, s.total_tests, s.status
    FROM public.submissions AS s WHERE s.match_id = p_match_id
    ORDER BY COALESCE(s.verdict_received_at, s.created_at), s.verdict_sequence, s.id;
END $$;

REVOKE ALL ON FUNCTION public.record_match_verdict(UUID, UUID, public.submission_language, TEXT, INTEGER, INTEGER, TEXT, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_match_verdicts(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_match_verdict(UUID, UUID, public.submission_language, TEXT, INTEGER, INTEGER, TEXT, TIMESTAMPTZ, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.lock_match_verdicts(UUID) TO service_role;
