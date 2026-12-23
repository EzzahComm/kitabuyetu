-- A date-only notice is retired at the start of its last day in Nairobi.
-- Never present that internal cutoff as a deadline supplied by the issuer.
ALTER TABLE private.opportunity_history
  ADD COLUMN deadline_date_only boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT date_only_requires_publication CHECK (NOT deadline_date_only OR publish);
