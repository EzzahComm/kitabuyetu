-- Publication belongs to the exact reviewed revision. Existing approvals stay private.
ALTER TABLE private.opportunity_history
  ADD COLUMN publish boolean NOT NULL DEFAULT false,
  ADD COLUMN job_department text,
  ADD COLUMN employment_type text,
  ADD CONSTRAINT publication_requires_review CHECK (
    (NOT publish OR (action = 'approved' AND actor_id IS NOT NULL AND import_id IS NOT NULL))
    AND (publish OR (job_department IS NULL AND employment_type IS NULL))
  );
