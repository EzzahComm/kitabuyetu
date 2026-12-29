-- NULL scheme_id preserves the general fund and the existing M-Pesa insert path.
CREATE TABLE public.welfare_schemes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80 AND lower(trim(name)) <> 'general welfare'),
  minimum_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (minimum_paid >= 0),
  benefit_limit numeric(14,2) NOT NULL CHECK (benefit_limit > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(group_id,id)
);
CREATE UNIQUE INDEX welfare_scheme_name ON public.welfare_schemes(group_id,lower(trim(name)));
ALTER TABLE public.welfare_schemes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON public.welfare_schemes
  USING (group_id=public.app_current_group_id()) WITH CHECK (group_id=public.app_current_group_id());

ALTER TABLE public.welfare_pool_contributions ADD COLUMN scheme_id uuid,
  ADD FOREIGN KEY(group_id,scheme_id) REFERENCES public.welfare_schemes(group_id,id);
ALTER TABLE public.welfare_requests ADD COLUMN scheme_id uuid,
  ADD FOREIGN KEY(group_id,scheme_id) REFERENCES public.welfare_schemes(group_id,id);
CREATE INDEX welfare_scheme_receipts ON public.welfare_pool_contributions(group_id,scheme_id,member_id);
CREATE INDEX welfare_scheme_cases ON public.welfare_requests(group_id,scheme_id,status);
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
    REVOKE ALL ON public.welfare_schemes FROM app_tenant;
    GRANT SELECT,INSERT ON public.welfare_schemes TO app_tenant;
    GRANT UPDATE(scheme_id) ON public.welfare_pool_contributions TO app_tenant;
  END IF;
END $$;
