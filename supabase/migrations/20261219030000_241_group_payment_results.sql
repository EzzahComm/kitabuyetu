-- Pair the two provider identifiers on new dispatches. Old in-flight rows
-- retain their existing originator lookup until they finish.
ALTER TABLE public.settlement_requests ADD COLUMN daraja_conversation_id text;
ALTER TABLE public.vendor_payments ADD COLUMN daraja_conversation_id text;
ALTER TABLE public.campaign_withdrawals ADD COLUMN daraja_conversation_id text;

-- Replay only authenticated callbacks captured server-side. The legacy
-- callback audit table has broader access and must not authorize payments.
CREATE TABLE private.group_payment_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rail text NOT NULL CHECK (rail IN ('b2b','b2c')),
  environment text NOT NULL CHECK (environment IN ('sandbox','production')),
  originator text NOT NULL,
  conversation text NOT NULL,
  payload jsonb NOT NULL,
  caller_ip text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz
);
CREATE INDEX group_results_pair ON private.group_payment_results(environment,originator,conversation);
CREATE TABLE private.group_payment_receipts (
  receipt text PRIMARY KEY,
  subject_id uuid NOT NULL UNIQUE,
  posted_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.group_payment_results,private.group_payment_receipts FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='app_tenant') THEN
    REVOKE ALL ON private.group_payment_results,private.group_payment_receipts FROM app_tenant;
  END IF;
END $$;
