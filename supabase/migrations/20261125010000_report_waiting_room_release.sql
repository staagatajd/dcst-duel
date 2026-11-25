DROP FUNCTION public.release_waiting_room(UUID, UUID);

CREATE FUNCTION public.release_waiting_room(p_match UUID, p_player UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    UPDATE public.matches SET status = 'finished', end_reason = 'cancelled',
        ended_at = now(), host_available = FALSE
    WHERE id = p_match AND player1_id = p_player AND status = 'waiting';
    IF FOUND THEN RETURN TRUE; END IF;

    UPDATE public.matches SET player2_id = NULL
    WHERE id = p_match AND player2_id = p_player AND status = 'waiting';
    RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.release_waiting_room(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_waiting_room(UUID, UUID) TO service_role;
