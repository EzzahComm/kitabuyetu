CREATE TABLE public.platform_slack_receipts (
 message_key text PRIMARY KEY,
 channel_id text NOT NULL,
 reserved_at timestamptz NOT NULL DEFAULT now(),
 slack_ts text
);
ALTER TABLE public.platform_slack_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_slack_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_slack_receipts FROM PUBLIC, anon, authenticated;
