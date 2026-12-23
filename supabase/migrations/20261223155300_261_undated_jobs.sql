ALTER TABLE private.opportunity_imports
  ADD COLUMN form_checked_at timestamptz,
  DROP CONSTRAINT opportunity_imports_check,
  ADD CONSTRAINT opportunity_imports_check CHECK (
    state <> 'approved' OR (
      (closes_at IS NOT NULL OR (kind = 'job' AND form_checked_at IS NOT NULL))
      AND application_url IS NOT NULL AND btrim(kenya_evidence) <> '' AND cardinality(flags) = 0
    )
  );
