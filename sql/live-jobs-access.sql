
-- Authorised outreach staff share the job board; preferences remain personal.
CREATE OR REPLACE FUNCTION vms_private.is_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
   SELECT 1 FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
   WHERE p.user_id=auth.uid() AND p.activity_archived IS NOT TRUE
     AND p.role IN ('admin','user') AND u.deleted_at IS NULL
 );
$$;
REVOKE ALL ON FUNCTION vms_private.is_staff() FROM PUBLIC;
GRANT USAGE ON SCHEMA vms_private TO authenticated;
GRANT EXECUTE ON FUNCTION vms_private.is_staff() TO authenticated;
CREATE OR REPLACE FUNCTION public.vms_my_profile()
RETURNS public.vms_consultants LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result public.vms_consultants; p public.user_profiles; mail text;
BEGIN
 IF NOT vms_private.is_staff() THEN RAISE EXCEPTION 'Outreach staff access is required' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.user_profiles WHERE user_id=auth.uid() LIMIT 1;
 SELECT lower(email) INTO mail FROM auth.users WHERE id=auth.uid();
 SELECT * INTO result FROM public.vms_consultants WHERE user_id=auth.uid();
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO public.vms_consultants (user_id,name,email,division,is_admin,active,alerts_enabled,alert_mode)
 VALUES (auth.uid(),coalesce(nullif(p.full_name,''),split_part(mail,'@',1)),mail,null,false,true,false,'off')
 ON CONFLICT (email) DO UPDATE SET user_id=excluded.user_id
 WHERE public.vms_consultants.user_id IS NULL
 RETURNING * INTO result;
 IF result.id IS NULL THEN RAISE EXCEPTION 'Consultant profile needs administrator review'; END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.vms_my_profile() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vms_my_profile() TO authenticated;

REVOKE ALL ON public.vms_jobs,public.vms_consultants,public.vms_match_rules,public.vms_sources,public.vms_ingest_log,public.vms_alerts FROM anon;
REVOKE ALL ON public.vms_jobs,public.vms_consultants,public.vms_match_rules,public.vms_sources,public.vms_ingest_log,public.vms_alerts FROM authenticated;
GRANT SELECT ON public.vms_jobs,public.vms_consultants,public.vms_sources,public.vms_match_rules,public.vms_alerts TO authenticated;
GRANT SELECT (id,created_at,source_key,method,subject,jobs_found,jobs_new,ok,error) ON public.vms_ingest_log TO authenticated;
GRANT UPDATE (alert_mode,alerts_enabled,division) ON public.vms_consultants TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.vms_match_rules TO authenticated;

DROP POLICY IF EXISTS vms_jobs_read ON public.vms_jobs;
CREATE POLICY vms_jobs_read ON public.vms_jobs FOR SELECT TO authenticated USING ((SELECT vms_private.is_staff()));
DROP POLICY IF EXISTS vms_jobs_update ON public.vms_jobs;
DROP POLICY IF EXISTS vms_consultants_read ON public.vms_consultants;
CREATE POLICY vms_consultants_read ON public.vms_consultants FOR SELECT TO authenticated
 USING ((SELECT vms_private.is_staff()) AND user_id=(SELECT auth.uid()));
DROP POLICY IF EXISTS vms_consultants_self_insert ON public.vms_consultants;
DROP POLICY IF EXISTS vms_consultants_self_update ON public.vms_consultants;
CREATE POLICY vms_consultants_self_update ON public.vms_consultants FOR UPDATE TO authenticated
 USING ((SELECT vms_private.is_staff()) AND user_id=(SELECT auth.uid()))
 WITH CHECK ((SELECT vms_private.is_staff()) AND user_id=(SELECT auth.uid()) AND alert_mode IN ('instant','digest','off'));
DROP POLICY IF EXISTS vms_sources_read ON public.vms_sources;
CREATE POLICY vms_sources_read ON public.vms_sources FOR SELECT TO authenticated USING ((SELECT vms_private.is_staff()));
DROP POLICY IF EXISTS vms_ingest_log_read ON public.vms_ingest_log;
CREATE POLICY vms_ingest_log_read ON public.vms_ingest_log FOR SELECT TO authenticated USING ((SELECT vms_private.is_staff()));
DROP POLICY IF EXISTS vms_rules_own_select ON public.vms_match_rules;
DROP POLICY IF EXISTS vms_rules_own_write ON public.vms_match_rules;
CREATE POLICY vms_rules_own_write ON public.vms_match_rules FOR ALL TO authenticated
 USING ((SELECT vms_private.is_staff()) AND consultant_id IN (SELECT id FROM public.vms_consultants WHERE user_id=(SELECT auth.uid())))
 WITH CHECK ((SELECT vms_private.is_staff()) AND consultant_id IN (SELECT id FROM public.vms_consultants WHERE user_id=(SELECT auth.uid())) AND (min_rate IS NULL OR min_rate>=0));
DROP POLICY IF EXISTS vms_alerts_own_read ON public.vms_alerts;
CREATE POLICY vms_alerts_own_read ON public.vms_alerts FOR SELECT TO authenticated
 USING ((SELECT vms_private.is_staff()) AND consultant_id IN (SELECT id FROM public.vms_consultants WHERE user_id=(SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.vms_update_job(p_id uuid,p_action text,p_status text DEFAULT NULL,p_note text DEFAULT NULL)
RETURNS public.vms_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.vms_jobs; display_name text;
BEGIN
 IF NOT vms_private.is_staff() THEN RAISE EXCEPTION 'Outreach staff access is required' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.vms_jobs WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job no longer exists'; END IF;
 IF p_action NOT IN ('claim','release','status','note') OR p_action IS NULL THEN RAISE EXCEPTION 'Invalid job action'; END IF;
 IF j.owner_id IS NOT NULL AND j.owner_id<>auth.uid() AND NOT public.is_admin() THEN
   RAISE EXCEPTION 'This job is already claimed by another consultant' USING ERRCODE='42501';
 END IF;
 IF p_action='claim' THEN
   IF j.status NOT IN ('new','working','submitted') THEN RAISE EXCEPTION 'This job is closed'; END IF;
   SELECT full_name INTO display_name FROM public.user_profiles WHERE user_id=auth.uid() LIMIT 1;
   j.owner_id=auth.uid(); j.owner_name=coalesce(display_name,'Consultant'); j.claimed_at=now();
   IF j.status='new' THEN j.status='working'; END IF;
 ELSIF p_action='release' THEN
   j.owner_id=NULL; j.owner_name=NULL; j.claimed_at=NULL;
 ELSIF p_action='status' THEN
   IF p_status IS NULL OR p_status NOT IN ('new','working','submitted','filled','lost','expired') THEN RAISE EXCEPTION 'Invalid job status'; END IF;
   j.status=p_status;
 END IF;
 UPDATE public.vms_jobs SET owner_id=j.owner_id,owner_name=j.owner_name,claimed_at=j.claimed_at,status=j.status,
  status_note=left(coalesce(p_note,status_note),2000) WHERE id=p_id RETURNING * INTO j;
 RETURN j;
END; $$;
REVOKE ALL ON FUNCTION public.vms_update_job(uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vms_update_job(uuid,text,text,text) TO authenticated;

CREATE INDEX IF NOT EXISTS vms_jobs_created_desc_idx ON public.vms_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS vms_match_rules_consultant_idx ON public.vms_match_rules(consultant_id);
CREATE INDEX IF NOT EXISTS vms_alerts_pending_idx ON public.vms_alerts(consultant_id,send_status);

ALTER TABLE public.vms_alerts ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.vms_alerts ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
ALTER TABLE public.vms_alerts ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE FUNCTION public.vms_claim_alerts(p_consultant uuid,p_mode text)
RETURNS SETOF public.vms_alerts LANGUAGE sql SET search_path = '' AS $$
 UPDATE public.vms_alerts SET send_status='processing',claimed_at=now(),attempts=attempts+1
 WHERE id IN (
   SELECT a.id FROM public.vms_alerts a JOIN public.vms_consultants c ON c.id=a.consultant_id
   WHERE a.consultant_id=p_consultant AND c.active AND c.alerts_enabled
     AND c.alert_mode=CASE WHEN p_mode='digest' THEN 'digest' ELSE 'instant' END
     AND a.send_status IN ('pending','failed') AND a.attempts<5 AND a.next_attempt_at<=now()
   ORDER BY a.created_at LIMIT 100 FOR UPDATE OF a SKIP LOCKED
 ) RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.vms_claim_alerts(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vms_claim_alerts(uuid,text) TO service_role;
-- No automatic resend after an ambiguous timeout: processing/uncertain rows need review.
