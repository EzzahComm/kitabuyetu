-- Additive HR workflow. Existing applications keep their stage and produce no historical mail.
ALTER TABLE public.job_applications
  ADD COLUMN owner_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  ADD COLUMN next_action text CHECK (length(next_action) <= 300),
  ADD COLUMN resume_review_status text CHECK (resume_review_status IN ('quarantined', 'cleared', 'rejected')),
  ADD COLUMN accepted_at timestamptz,
  ADD COLUMN acceptance_evidence text CHECK (length(acceptance_evidence) <= 1000);

CREATE INDEX idx_job_applications_intake ON public.job_applications (job_slug, lower(applicant_email));
CREATE INDEX idx_job_applications_queue ON public.job_applications (stage, created_at DESC, id);

ALTER TABLE public.hr_onboarding_tasks
  ADD COLUMN owner_employee_id uuid REFERENCES public.hr_employees(id) ON DELETE SET NULL;
CREATE INDEX idx_hr_onboarding_due
  ON public.hr_onboarding_tasks (due_date, id)
  WHERE status IN ('pending', 'in_progress') AND due_date IS NOT NULL;

CREATE TABLE public.hr_mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('application_receipt', 'employee_welcome', 'onboarding_reminder','interview','offer','rejected','backlog')),
  dedup_key text NOT NULL UNIQUE,
  application_id uuid REFERENCES public.job_applications(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES public.hr_employees(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.hr_onboarding_tasks(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'accepted', 'delivered', 'bounced', 'failed', 'needs_review', 'cancelled')),
  approved_by uuid REFERENCES public.members,
  expected_stage public.job_application_stage,
  last_attempt_at timestamptz,
  replay_at timestamptz,
  address_digest text,
  reminder_for date,
  provider_message_id text,
  failure_code text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('interview','offer','rejected','backlog') OR (approved_by IS NOT NULL AND expected_stage IS NOT NULL)),
  CHECK (kind <> 'onboarding_reminder' OR reminder_for IS NOT NULL),
  CHECK (
    (kind IN ('application_receipt','interview','offer','rejected','backlog') AND application_id IS NOT NULL AND employee_id IS NULL AND task_id IS NULL)
    OR (kind = 'employee_welcome' AND application_id IS NOT NULL AND employee_id IS NOT NULL AND task_id IS NULL)
    OR (kind = 'onboarding_reminder' AND application_id IS NULL AND employee_id IS NOT NULL AND task_id IS NOT NULL)
  )
);

CREATE INDEX idx_hr_mail_due ON public.hr_mail_outbox (available_at, id) WHERE status = 'queued';
CREATE INDEX idx_hr_mail_claim ON public.hr_mail_outbox (claimed_at) WHERE status = 'sending';
CREATE INDEX idx_hr_mail_application ON public.hr_mail_outbox (application_id, created_at);

CREATE TABLE public.hr_mail_pauses (
  route text PRIMARY KEY CHECK (route IN ('careers', 'hr')),
  reason text NOT NULL,
  paused_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.hr_mail_suppressions (
  address_digest text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.hr_mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_mail_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_mail_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_mail_outbox, public.hr_mail_pauses, public.hr_mail_suppressions FROM PUBLIC, anon, authenticated;

CREATE TABLE public.hr_reviewer_grants (
  member_id uuid PRIMARY KEY REFERENCES public.members ON DELETE CASCADE,
  granted_by uuid NOT NULL REFERENCES public.members,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.hr_vacancy_managers (
  job_slug text NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.hr_employees ON DELETE CASCADE,
  PRIMARY KEY(job_slug,employee_id)
);
ALTER TABLE public.hr_reviewer_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_vacancy_managers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_reviewer_grants,public.hr_vacancy_managers FROM PUBLIC,anon,authenticated;

CREATE INDEX idx_hr_mail_employee ON public.hr_mail_outbox(employee_id,created_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hr_mail_outbox, public.hr_mail_pauses,
 public.hr_mail_suppressions, public.hr_reviewer_grants, public.hr_vacancy_managers TO service_role;

CREATE TABLE public.hr_employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.hr_employees ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('contract','identity','payroll')),
  employee_visible boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_hr_docs_employee ON public.hr_employee_documents(employee_id);
CREATE TABLE public.hr_delivery_events (
  event_id uuid PRIMARY KEY,
  mail_id uuid NOT NULL REFERENCES public.hr_mail_outbox ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hr_employee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_delivery_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_employee_documents,public.hr_delivery_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.hr_employee_documents,public.hr_delivery_events TO service_role;
DO $$
BEGIN
 IF to_regclass('storage.buckets') IS NOT NULL THEN
   EXECUTE 'INSERT INTO storage.buckets(id,name,public) VALUES (''hr-documents'',''hr-documents'',false),(''resumes'',''resumes'',false) ON CONFLICT (id) DO UPDATE SET public=false';
 END IF;
END $$;
CREATE TABLE public.hr_smtp_budget (
  lane text PRIMARY KEY CHECK (lane IN ('hr','general')),
  next_send_at timestamptz NOT NULL
);
ALTER TABLE public.hr_smtp_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_smtp_budget FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.hr_smtp_budget TO service_role;
CREATE TABLE public.hr_vacancy_rules(
 job_slug text PRIMARY KEY CHECK(length(job_slug) BETWEEN 1 AND 180),
 intake_open boolean NOT NULL,
 cv_required boolean NOT NULL
);
ALTER TABLE public.hr_vacancy_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_vacancy_rules FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.hr_vacancy_rules TO service_role;
CREATE UNIQUE INDEX idx_hr_new_hire_link ON public.job_applications(hired_employee_id) WHERE accepted_at IS NOT NULL;
ALTER TYPE hr_onboarding_task_status ADD VALUE IF NOT EXISTS 'cancelled';
CREATE INDEX idx_hr_cv_scan ON public.job_applications(created_at) WHERE resume_path IS NOT NULL AND (resume_review_status IS NULL OR resume_review_status='quarantined');
CREATE INDEX idx_hr_mail_issues ON public.hr_mail_outbox(updated_at DESC)
 WHERE status IN ('failed','bounced','needs_review');
