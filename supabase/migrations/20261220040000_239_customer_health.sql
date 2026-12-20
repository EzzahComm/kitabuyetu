-- Internal customer success, separate from the customer's group-risk dashboard.
CREATE TABLE public.enterprise_customer_health (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
 score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
 band text NOT NULL CHECK (band IN ('New','Healthy','Engaged','Needs attention','At risk','Critical')),
 progress smallint NOT NULL CHECK (progress BETWEEN 0 AND 100),
 inactive boolean NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 last_followup_at timestamptz,
 revision bigint NOT NULL DEFAULT 1
);
CREATE INDEX enterprise_customer_health_due ON public.enterprise_customer_health(checked_at);
ALTER TABLE public.enterprise_customer_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_customer_health FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_customer_health FROM PUBLIC, anon, authenticated;
ALTER TABLE public.platform_integration_deliveries DROP CONSTRAINT platform_integration_deliveries_event_type_check,
 ADD CONSTRAINT platform_integration_deliveries_event_type_check CHECK
 (event_type IN ('trial.started','invoice.settled','customer.health_changed','customer.followup','onboarding.completed'));
