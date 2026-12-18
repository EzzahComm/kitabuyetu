-- Existing attempts were sandbox-only. Pin the provider environment so an
-- environment change cannot move a queued payout between sandbox and production.
ALTER TABLE public.member_payout_b2c_attempts
  ADD COLUMN environment text NOT NULL DEFAULT 'sandbox'
    CHECK (environment IN ('sandbox', 'production'));

CREATE INDEX member_payout_b2c_live_sender_idx
  ON public.member_payout_b2c_attempts (shortcode, payout_id)
  WHERE environment = 'production';

-- Read-only Daraja queries have separate callback IDs and never claim a send.
ALTER TABLE public.member_payout_b2c_attempts ADD COLUMN candidate_receipt text;

CREATE TABLE public.member_payout_b2c_queries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id uuid NOT NULL REFERENCES public.member_payout_b2c_attempts(payout_id),
  kind text NOT NULL CHECK (kind IN ('balance', 'status')),
  receipt text,
  requested_by uuid REFERENCES public.members(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  conversation_id text,
  originator_id text,
  resolved_at timestamptz,
  utility_kes numeric(15,2),
  charges_kes numeric(15,2),
  CHECK ((kind = 'status') = (receipt IS NOT NULL)),
  UNIQUE (payout_id, id)
);

CREATE INDEX member_payout_b2c_queries_latest_idx
  ON public.member_payout_b2c_queries (payout_id, kind, requested_at DESC);

ALTER TABLE public.member_payout_b2c_evidence
  DROP CONSTRAINT member_payout_b2c_evidence_kind_check,
  ADD COLUMN query_id uuid,
  ADD FOREIGN KEY (payout_id, query_id) REFERENCES public.member_payout_b2c_queries(payout_id, id),
  ADD CHECK (kind IN ('result','timeout','statement','balance','balance_timeout','status','status_timeout')),
  ADD CHECK ((kind IN ('balance','balance_timeout','status','status_timeout')) = (query_id IS NOT NULL));

ALTER TABLE public.member_payout_b2c_queries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_payout_b2c_queries FROM PUBLIC, anon, authenticated, service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    REVOKE ALL ON public.member_payout_b2c_queries FROM app_tenant;
  END IF;
END $$;
