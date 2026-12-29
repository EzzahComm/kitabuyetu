-- Existing dues plans keep their current behaviour and tenant policies.
CREATE UNIQUE INDEX rotary_project_group_key ON public.group_projects(group_id,id);
ALTER TABLE public.dues_plans
 ADD COLUMN rotary_kind text,
 ADD COLUMN project_id uuid,
 ADD COLUMN fundraising_goal numeric(14,2),
 ADD FOREIGN KEY (group_id,project_id) REFERENCES public.group_projects(group_id,id),
 ADD CONSTRAINT rotary_plan_fields CHECK (
   CASE WHEN rotary_kind='project' THEN
     project_id IS NOT NULL AND fundraising_goal IS NOT NULL AND fundraising_goal>0 AND cadence='once'
   ELSE project_id IS NULL AND fundraising_goal IS NULL AND (
     rotary_kind IS NULL OR (rotary_kind='subscription' AND cadence='yearly')
     OR (rotary_kind IN ('fine','happy_dollar') AND cadence='once') OR rotary_kind='fellowship')
   END
 );

CREATE UNIQUE INDEX rotary_donation_group_key ON public.campaign_donations(group_id,id);
CREATE TABLE public.rotary_guest_pledges (
 id uuid PRIMARY KEY,
 group_id uuid NOT NULL,
 plan_id uuid NOT NULL,
 guest_name text NOT NULL CHECK(length(btrim(guest_name)) BETWEEN 1 AND 100),
 amount numeric(14,2) NOT NULL CHECK(amount>0),
 donation_id uuid UNIQUE,
 FOREIGN KEY(group_id,donation_id) REFERENCES public.campaign_donations(group_id,id),
 voided_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(group_id,plan_id) REFERENCES public.dues_plans(group_id,id) ON DELETE CASCADE,
 CHECK(voided_at IS NULL OR donation_id IS NULL)
);
CREATE INDEX rotary_guests_by_plan ON public.rotary_guest_pledges(group_id,plan_id);
ALTER TABLE public.rotary_guest_pledges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotary_guest_pledges FORCE ROW LEVEL SECURITY;
CREATE POLICY rotary_guest_scope ON public.rotary_guest_pledges
 USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id());
REVOKE ALL ON public.rotary_guest_pledges FROM PUBLIC,anon,authenticated;
DO $$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
  GRANT SELECT,INSERT,UPDATE ON public.rotary_guest_pledges TO app_tenant;
 END IF;
END $$;
