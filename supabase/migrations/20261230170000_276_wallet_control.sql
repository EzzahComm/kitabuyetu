-- Forward-only platform control. No seed, financial DML or tenant access.
CREATE TABLE public.mpesa_wallet_snapshots (
  environment text NOT NULL CHECK (environment IN ('production','sandbox')),
  shortcode text NOT NULL CHECK (shortcode ~ '^[0-9]{5,10}$'),
  originator text NOT NULL CHECK (btrim(originator) <> ''),
  conversation text NOT NULL CHECK (btrim(conversation) <> ''),
  requested_at timestamptz,
  received_at timestamptz,
  available_kes numeric(20,2),
  PRIMARY KEY (environment,shortcode,originator,conversation),
  CHECK ((available_kes IS NULL) = (received_at IS NULL)),
  CHECK (requested_at IS NOT NULL OR received_at IS NOT NULL)
);
ALTER TABLE public.mpesa_wallet_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mpesa_wallet_snapshots FROM PUBLIC;
CREATE INDEX wallet_snapshot_cutoff ON public.mpesa_wallet_snapshots(environment,shortcode,received_at)
 WHERE requested_at IS NOT NULL AND received_at IS NOT NULL;
