CREATE TABLE public.enterprise_outreach_inbox_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id text NOT NULL UNIQUE,
  imap_uid bigint NOT NULL UNIQUE,
  in_reply_to text,
  references_header text[] NOT NULL DEFAULT '{}',
  sender_email text NOT NULL,
  recipient_emails text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL DEFAULT '',
  body_text text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL,
  draft_id uuid REFERENCES public.enterprise_outreach_drafts(id) ON DELETE SET NULL,
  intent text NOT NULL DEFAULT 'unclear' CHECK (intent IN ('interested','question','not_now','unsubscribe','out_of_office','wrong_contact','unclear')),
  processing_status text NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received','matched','needs_review','processed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enterprise_outreach_inbox_draft_idx ON public.enterprise_outreach_inbox_messages(draft_id, received_at DESC);
CREATE INDEX enterprise_outreach_inbox_status_idx ON public.enterprise_outreach_inbox_messages(processing_status, received_at);
ALTER TABLE public.enterprise_outreach_inbox_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_outreach_inbox_messages FROM PUBLIC, anon, authenticated;
