ALTER TABLE public.enterprise_outreach_drafts
  ADD COLUMN eligibility text NOT NULL DEFAULT 'pending'
    CHECK (eligibility IN ('pending', 'eligible', 'ineligible')),
  ADD COLUMN eligibility_reason text,
  ADD CONSTRAINT enterprise_outreach_eligibility_reason CHECK (
    eligibility = 'pending' OR length(btrim(coalesce(eligibility_reason, ''))) > 0
  );

ALTER TABLE public.enterprise_outreach_review_events
  DROP CONSTRAINT enterprise_outreach_review_events_action_check,
  ADD CONSTRAINT enterprise_outreach_review_events_action_check
    CHECK (action IN ('create', 'edit', 'submit', 'approve', 'return', 'eligibility')),
  ADD COLUMN eligibility text CHECK (eligibility IN ('pending', 'eligible', 'ineligible')),
  ADD COLUMN eligibility_reason text;
