-- No row means the original staff welcome page.
CREATE TABLE public.enterprise_sites (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL CHECK (revision > 0),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft)='object'),
  published jsonb CHECK (jsonb_typeof(published)='object')
);
ALTER TABLE public.enterprise_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_sites FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_sites FROM PUBLIC, anon, authenticated;
CREATE POLICY enterprise_site_scope ON public.enterprise_sites
  USING (organization_id = app_current_organization_id()
         AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'))
  WITH CHECK (organization_id = app_current_organization_id()
         AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'));
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
    REVOKE ALL ON public.enterprise_sites FROM app_tenant;
    GRANT SELECT, INSERT, UPDATE ON public.enterprise_sites TO app_tenant;
  END IF;
END $$;
