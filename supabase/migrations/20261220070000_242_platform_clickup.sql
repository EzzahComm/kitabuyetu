ALTER TABLE public.platform_integration_deliveries DROP CONSTRAINT platform_integration_deliveries_event_type_check,
 ADD CONSTRAINT platform_integration_deliveries_event_type_check CHECK
 (event_type IN ('trial.started','invoice.settled','customer.health_changed','customer.followup','onboarding.completed','clickup.bootstrap','clickup.support'));

-- A reservation without a remote ID requires reconciliation before another POST.
CREATE TABLE public.platform_clickup_tasks (
 source_key text PRIMARY KEY,
 list_id text NOT NULL,
 task_id text UNIQUE,
 digest text,
 reserved_at timestamptz NOT NULL DEFAULT now(),
 remote_status text,
 remote_changed_at bigint
);
ALTER TABLE public.platform_clickup_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_clickup_tasks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_clickup_tasks FROM PUBLIC, anon, authenticated;
