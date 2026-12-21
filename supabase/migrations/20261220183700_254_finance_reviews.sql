BEGIN;
CREATE SCHEMA finance_reviews;
REVOKE ALL ON SCHEMA finance_reviews FROM PUBLIC;
CREATE TABLE finance_reviews.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id text NOT NULL,
  batch text NOT NULL,
  scope_hash text NOT NULL CHECK (scope_hash ~ '^[0-9a-f]{64}$'),
  action text NOT NULL CHECK (action IN ('submit','approve','reject')),
  actor uuid NOT NULL REFERENCES public.members(id),
  evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 96),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(request_id, batch, actor)
);
CREATE UNIQUE INDEX one_event_per_stage ON finance_reviews.events
  (request_id,batch,(action='submit'));
CREATE FUNCTION finance_reviews.prevent_edit() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Finance review events are immutable';
END;
$$;
CREATE TRIGGER immutable_review BEFORE UPDATE OR DELETE ON finance_reviews.events
FOR EACH ROW EXECUTE FUNCTION finance_reviews.prevent_edit();

-- No actor, evidence, amounts or member information crosses the relay boundary.
CREATE VIEW finance_reviews.notices AS
SELECT e.id,e.request_id,e.batch,e.action,e.recorded_at,
  EXISTS (SELECT FROM finance_reviews.events d
     WHERE d.request_id=e.request_id AND d.batch=e.batch AND d.action <> 'submit') AS decided
FROM finance_reviews.events e;
CREATE TABLE finance_reviews.deliveries (
  event_id uuid REFERENCES finance_reviews.events(id),
  kind text CHECK (kind IN ('submit','approve','reject','reminder','escalation')),
  delivered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(event_id,kind)
);
REVOKE ALL ON ALL TABLES IN SCHEMA finance_reviews FROM PUBLIC;
COMMIT;
