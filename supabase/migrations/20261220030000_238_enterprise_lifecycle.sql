-- Existing coverage rows retain their original timestamps and unknown policy.
ALTER TABLE public.enterprise_coverage
  ADD COLUMN trial_policy text CHECK (trial_policy IN ('standard','pilot')),
  ADD COLUMN trial_started_at timestamptz,
  ADD COLUMN trial_days integer CHECK (trial_days BETWEEN 1 AND 365),
  ADD COLUMN grace_days integer CHECK (grace_days BETWEEN 0 AND 30),
  ADD COLUMN invoice_lead_days integer CHECK (invoice_lead_days BETWEEN 0 AND 365),
  ADD CONSTRAINT enterprise_policy_complete CHECK (
    num_nonnulls(trial_policy,trial_started_at,trial_days,grace_days,invoice_lead_days) IN (0,5)
    AND invoice_lead_days <= trial_days
  );

-- Platform-only delivery receipts survive job_queue pruning. No customer payloads.
CREATE TABLE public.platform_integration_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  event_type text NOT NULL CHECK (event_type IN ('trial.started','invoice.settled')),
  entity_key text NOT NULL,
  destination text NOT NULL CHECK (destination IN ('clickup','slack','sheets')),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  lease_until timestamptz,
  lease_token uuid,
  UNIQUE (organization_id,event_type,entity_key,destination)
);
ALTER TABLE public.platform_integration_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_integration_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_integration_deliveries FROM PUBLIC, anon, authenticated;
