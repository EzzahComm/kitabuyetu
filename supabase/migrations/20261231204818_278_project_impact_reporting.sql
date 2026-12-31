-- Sharing is a separate opt-in, not implied by internal import approval.
INSERT INTO public.feature_flags(key,name,description,enabled,rollout_pct,applies_to,conditions)
VALUES('project_impact_sharing','Project Impact sharing','Independently reviewed aggregate snapshots',false,100,'group','{"group_ids":[]}'::jsonb)
ON CONFLICT(key) DO NOTHING;

-- Project and date range reporting index complements the per-indicator index.
CREATE INDEX project_impact_values_report_range_idx ON public.project_impact_values(group_id,project_id,period_start,period_end);

CREATE TABLE public.project_impact_releases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 group_id uuid NOT NULL,
 project_id uuid NOT NULL,
 audience text NOT NULL CHECK(audience IN ('partner','public')),
 organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=32768),
 source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
 privacy_reviewed boolean NOT NULL CHECK(privacy_reviewed),
 created_by uuid NOT NULL REFERENCES public.members(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','revoked')),
 reviewed_by uuid REFERENCES public.members(id),
 reviewed_at timestamptz,
 revoked_by uuid REFERENCES public.members(id),
 revoked_at timestamptz,
 FOREIGN KEY(group_id,project_id) REFERENCES public.group_projects(group_id,id) ON DELETE CASCADE,
 CHECK((audience='partner')=(organization_id IS NOT NULL)),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '7 days'),
 CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND revoked_by IS NULL AND revoked_at IS NULL) OR
    (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_by<>created_by AND reviewed_at IS NOT NULL AND revoked_by IS NULL AND revoked_at IS NULL) OR
    (status='revoked' AND reviewed_by IS NOT NULL AND reviewed_by<>created_by AND reviewed_at IS NOT NULL AND revoked_by IS NOT NULL AND revoked_at IS NOT NULL))
);
CREATE INDEX project_impact_releases_owner_idx ON public.project_impact_releases(group_id,project_id,created_at DESC,id DESC);
ALTER TABLE public.project_impact_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_impact_releases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_impact_releases FROM PUBLIC,anon,authenticated;
CREATE POLICY impact_release_read ON public.project_impact_releases FOR SELECT
 USING(group_id=(SELECT public.app_current_group_id()) AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer'));
CREATE POLICY impact_release_stage ON public.project_impact_releases FOR INSERT
 WITH CHECK(group_id=(SELECT public.app_current_group_id()) AND (SELECT public.app_current_role())='chairperson'
 AND created_by=(SELECT public.app_current_user_id()) AND status='pending');
CREATE POLICY impact_release_change ON public.project_impact_releases FOR UPDATE
 USING(group_id=(SELECT public.app_current_group_id()) AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND ((status='pending' AND created_by<>(SELECT public.app_current_user_id())) OR status='approved'))
 WITH CHECK(group_id=(SELECT public.app_current_group_id()) AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND ((status IN ('approved','rejected') AND reviewed_by=(SELECT public.app_current_user_id()) AND created_by<>(SELECT public.app_current_user_id()))
       OR (status='revoked' AND revoked_by=(SELECT public.app_current_user_id()))));

-- Narrow updates only, with explicit transition and immutable review history.
CREATE FUNCTION public.project_impact_release_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.status='pending' AND NEW.status IN ('approved','rejected') AND
    NEW.reviewed_by IS DISTINCT FROM OLD.created_by AND NEW.reviewed_by=public.app_current_user_id() AND
    NEW.reviewed_at IS NOT NULL AND OLD.expires_at>now() THEN RETURN NEW; END IF;
 IF OLD.status='approved' AND NEW.status='revoked' AND NEW.revoked_by=public.app_current_user_id() AND
    NEW.reviewed_by=OLD.reviewed_by AND NEW.reviewed_at=OLD.reviewed_at AND NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Invalid release transition' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION public.project_impact_release_transition() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_impact_release_transition BEFORE UPDATE ON public.project_impact_releases
FOR EACH ROW EXECUTE FUNCTION public.project_impact_release_transition();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
   REVOKE ALL ON public.project_impact_releases FROM app_tenant;
   GRANT SELECT,INSERT ON public.project_impact_releases TO app_tenant;
   GRANT UPDATE(status,reviewed_by,reviewed_at,revoked_by,revoked_at) ON public.project_impact_releases TO app_tenant;
 END IF;
END $$;
