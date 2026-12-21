ALTER TABLE public.enterprise_outreach_drafts
  ADD COLUMN delivery_status text CHECK (delivery_status IN ('queued', 'sending', 'sent', 'blocked', 'needs_attention')),
  ADD COLUMN delivery_attempted_at timestamptz,
  ADD COLUMN delivery_message_id text,
  ADD CONSTRAINT enterprise_outreach_approved_delivery CHECK (delivery_status IS NULL OR status = 'approved');

CREATE INDEX enterprise_outreach_queued_idx ON public.enterprise_outreach_drafts (id)
  WHERE delivery_status = 'queued';

CREATE INDEX enterprise_outreach_attempted_idx ON public.enterprise_outreach_drafts (delivery_attempted_at)
  WHERE delivery_attempted_at IS NOT NULL;
