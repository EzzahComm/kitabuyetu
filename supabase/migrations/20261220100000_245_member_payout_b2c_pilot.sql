-- Sandbox outbox and durable provider evidence. Tenant-facing code continues
-- to use disbursement_requests and its existing RLS policies.
CREATE TABLE public.member_payout_b2c_attempts (
  payout_id uuid PRIMARY KEY REFERENCES public.disbursement_requests(id),
  request_id text NOT NULL UNIQUE,
  shortcode text NOT NULL,
  fee numeric(15,2) NOT NULL CHECK (fee >= 0),
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'sending', 'accepted', 'unknown', 'settled', 'failed')),
  provider_originator_id text UNIQUE,
  provider_conversation_id text UNIQUE,
  evidence_conflict boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.member_payout_b2c_evidence (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payout_id uuid NOT NULL REFERENCES public.member_payout_b2c_attempts(payout_id),
  kind text NOT NULL CHECK (kind IN ('result', 'timeout', 'statement')),
  fingerprint text NOT NULL,
  body jsonb NOT NULL,
  recorded_by uuid REFERENCES public.members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  retry_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payout_id, kind, fingerprint)
);

CREATE INDEX member_payout_b2c_queue_idx
  ON public.member_payout_b2c_attempts (created_at) WHERE state = 'queued';
CREATE INDEX member_payout_b2c_replay_idx
  ON public.member_payout_b2c_evidence (retry_at, id) WHERE processed_at IS NULL;

ALTER TABLE public.member_payout_b2c_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_payout_b2c_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_payout_b2c_attempts, public.member_payout_b2c_evidence
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.member_payout_b2c_evidence_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    REVOKE ALL ON public.member_payout_b2c_attempts, public.member_payout_b2c_evidence FROM app_tenant;
    REVOKE ALL ON SEQUENCE public.member_payout_b2c_evidence_id_seq FROM app_tenant;
  END IF;
END $$;
