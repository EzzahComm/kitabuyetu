ALTER TABLE public.welfare_schemes
 ADD COLUMN monthly_due numeric(14,2) NOT NULL DEFAULT 0 CHECK(monthly_due>=0),
 ADD COLUMN approvals_required smallint NOT NULL DEFAULT 1 CHECK(approvals_required IN (1,2));

CREATE TABLE public.welfare_beneficiaries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
 member_id uuid NOT NULL REFERENCES public.members(id),
 membership_id uuid NOT NULL REFERENCES public.group_members(id) ON DELETE CASCADE,
 full_name text NOT NULL CHECK(length(trim(full_name)) BETWEEN 2 AND 120),
 relationship text NOT NULL CHECK(length(trim(relationship)) BETWEEN 2 AND 60),
 created_at timestamptz NOT NULL DEFAULT now(),
 archived_at timestamptz,
 UNIQUE(group_id,member_id,id)
);
CREATE UNIQUE INDEX welfare_active_beneficiary ON public.welfare_beneficiaries
 (membership_id,lower(full_name),lower(relationship)) WHERE archived_at IS NULL;

ALTER TABLE public.welfare_requests
 ADD COLUMN beneficiary_id uuid,
 ADD FOREIGN KEY(group_id,member_id,beneficiary_id) REFERENCES public.welfare_beneficiaries(group_id,member_id,id),
 ADD COLUMN proposed_amount numeric CHECK(proposed_amount>0 AND proposed_amount<=amount_requested),
 ADD UNIQUE(group_id,id);
CREATE TABLE public.welfare_decisions (
 group_id uuid NOT NULL,
 request_id uuid NOT NULL,
 officer_id uuid NOT NULL REFERENCES public.members(id),
 decision text NOT NULL CHECK(decision IN ('approve','reject')),
 amount numeric,
 reason text,
 decided_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,officer_id),
 FOREIGN KEY(group_id,request_id) REFERENCES public.welfare_requests(group_id,id) ON DELETE CASCADE,
 CHECK((decision='approve' AND amount IS NOT NULL AND amount>0) OR
       (decision='reject' AND reason IS NOT NULL AND length(trim(reason))>=5))
);
ALTER TABLE public.welfare_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.welfare_beneficiaries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON public.welfare_decisions USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id());
CREATE POLICY tenant_only ON public.welfare_beneficiaries USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id());
DO $$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
   REVOKE ALL ON public.welfare_decisions,public.welfare_beneficiaries FROM app_tenant;
   GRANT SELECT,INSERT ON public.welfare_decisions,public.welfare_beneficiaries TO app_tenant;
   GRANT UPDATE(archived_at) ON public.welfare_beneficiaries TO app_tenant;
 END IF;
END $$;
