BEGIN;
INSERT INTO auth.users(id, raw_user_meta_data) VALUES
 ('10000000-0000-0000-0000-000000000001','{"username":"room_host"}'),
 ('10000000-0000-0000-0000-000000000002','{"username":"room_guest"}'),
 ('10000000-0000-0000-0000-000000000003','{"username":"room_third"}');
INSERT INTO public.problems(title,description,difficulty,time_limit_ms)
VALUES ('Room test','Fixture',1,1000);
DO $$
DECLARE
 h UUID := '10000000-0000-0000-0000-000000000001';
 g UUID := '10000000-0000-0000-0000-000000000002';
 t UUID := '10000000-0000-0000-0000-000000000003';
 m public.matches;
 rejected BOOLEAN;
BEGIN
 m := public.create_waiting_room(h,'PUBLIC','public');
 IF m.status <> 'waiting' OR m.player2_id IS NOT NULL OR NOT m.host_available
    OR m.visibility <> 'public' OR m.expires_at <= now() THEN
    RAISE EXCEPTION 'Invalid initial reservation';
 END IF;
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(h,'PUBLIC',TRUE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Self join accepted'; END IF;
 PERFORM public.reserve_room_slot(g,'PUBLIC',TRUE);
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(t,'PUBLIC',TRUE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Third player accepted'; END IF;
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(g,'PUBLIC',TRUE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Duplicate join accepted'; END IF;
 -- An unrelated user cannot release anyone's membership.
 PERFORM public.release_waiting_room(m.id,t);
 IF (SELECT player2_id FROM public.matches WHERE id=m.id) <> g THEN
   RAISE EXCEPTION 'Unauthorized release';
 END IF;
 PERFORM public.release_waiting_room(m.id,g);
 PERFORM public.reserve_room_slot(t,'PUBLIC',TRUE);
 PERFORM public.release_waiting_room(m.id,h);
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(g,'PUBLIC',TRUE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Cancelled room accepted'; END IF;
 m := public.create_waiting_room(h,'SECRET','private');
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(g,'SECRET',TRUE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Private room accepted through discovery'; END IF;
 PERFORM public.reserve_room_slot(g,'SECRET',FALSE);
 PERFORM public.release_waiting_room(m.id,g);
 UPDATE public.matches SET host_available=FALSE WHERE id=m.id;
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(g,'SECRET',FALSE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Offline host accepted a guest'; END IF;
 UPDATE public.matches SET expires_at=now()-interval '1 second' WHERE id=m.id;
 PERFORM public.expire_waiting_rooms();
 IF (SELECT status FROM public.matches WHERE id=m.id) <> 'finished' THEN
   RAISE EXCEPTION 'Expired room did not finish';
 END IF;
 m := public.create_waiting_room(h,'SECRET','private'); -- code reuse after closure
 UPDATE public.matches SET player2_id=g, status='in_progress' WHERE id=m.id;
 PERFORM public.finish_match(m.id,h,FALSE,'accepted',TRUE);
 rejected := FALSE;
 BEGIN PERFORM public.reserve_room_slot(t,'SECRET',FALSE);
 EXCEPTION WHEN raise_exception THEN rejected := TRUE; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Completed room accepted'; END IF;
 IF has_function_privilege('authenticated','public.reserve_room_slot(uuid,text,boolean)','EXECUTE')
    OR has_function_privilege('anon','public.create_waiting_room(uuid,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.release_waiting_room(uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.expire_waiting_rooms()','EXECUTE') THEN
   RAISE EXCEPTION 'Client can execute a backend room function';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='matches'
            AND cmd IN ('INSERT','UPDATE','ALL')) THEN
   RAISE EXCEPTION 'Clients can write match state';
 END IF;
 IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='matches') <> 1 THEN
   RAISE EXCEPTION 'Participant-only match RLS changed';
 END IF;
END $$;
-- Exercise the actual participant-only RLS with an authenticated connection.
SELECT public.create_waiting_room('10000000-0000-0000-0000-000000000001','RLSAAA','public');
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT, UPDATE ON public.matches TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.matches WHERE room_code='RLSAAA') THEN
   RAISE EXCEPTION 'Public discovery bypassed participant RLS';
 END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.matches WHERE room_code='RLSAAA') THEN
   RAISE EXCEPTION 'Host cannot read own reservation';
 END IF;
 UPDATE public.matches SET status='in_progress' WHERE room_code='RLSAAA';
 IF FOUND THEN RAISE EXCEPTION 'Client changed match status'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
