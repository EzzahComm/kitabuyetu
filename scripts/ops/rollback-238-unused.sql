-- Only for an unused rollout. Stop producers and workers before attempting.
BEGIN;
LOCK TABLE public.enterprise_coverage, public.platform_integration_deliveries IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.enterprise_coverage WHERE trial_policy IS NOT NULL)
     OR EXISTS (SELECT FROM public.platform_integration_deliveries)
     OR EXISTS (SELECT FROM public.job_queue WHERE type='platform_delivery') THEN
    RAISE EXCEPTION 'Stage 1 records exist. Keep the schema and roll back application code only.';
  END IF;
END $$;
DROP TABLE public.platform_integration_deliveries;
ALTER TABLE public.enterprise_coverage
 DROP CONSTRAINT enterprise_policy_complete,
 DROP COLUMN trial_policy, DROP COLUMN trial_started_at, DROP COLUMN trial_days,
 DROP COLUMN grace_days, DROP COLUMN invoice_lead_days;
COMMIT;
