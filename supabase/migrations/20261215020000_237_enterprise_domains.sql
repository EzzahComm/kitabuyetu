-- A pending request cannot reserve a name or replace a working address.
CREATE TABLE public.enterprise_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  hostname text NOT NULL CHECK (hostname = lower(hostname) AND length(hostname) BETWEEN 4 AND 230),
  challenge uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz
);
CREATE UNIQUE INDEX enterprise_domain_slot ON public.enterprise_domains(organization_id, (verified_at IS NOT NULL));
CREATE UNIQUE INDEX enterprise_domain_owner ON public.enterprise_domains(hostname) WHERE verified_at IS NOT NULL;
ALTER TABLE public.enterprise_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_domains FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_domains FROM PUBLIC, anon, authenticated;
CREATE POLICY enterprise_domain_scope ON public.enterprise_domains
  USING (organization_id = app_current_organization_id()
         AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'))
  WITH CHECK (organization_id = app_current_organization_id()
         AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'));
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.enterprise_domains TO app_tenant;
  END IF;
END $$;
