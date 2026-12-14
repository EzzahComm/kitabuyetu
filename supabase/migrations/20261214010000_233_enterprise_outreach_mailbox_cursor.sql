CREATE TABLE public.enterprise_outreach_mailbox_cursors (
  mailbox_key text PRIMARY KEY,
  last_uid bigint NOT NULL CHECK (last_uid BETWEEN 1 AND 4294967295)
);
ALTER TABLE public.enterprise_outreach_mailbox_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_outreach_mailbox_cursors FROM PUBLIC, anon, authenticated;

-- A UID can be reused after UIDVALIDITY changes. Deduplicate using Message-ID
-- (or mailbox generation and UID when the sender omitted Message-ID).
ALTER TABLE public.enterprise_outreach_inbox_messages
  DROP CONSTRAINT enterprise_outreach_inbox_messages_imap_uid_key;

-- Reopen old automatic matches if the sender did not identify the linked prospect.
UPDATE public.enterprise_outreach_inbox_messages AS m
SET draft_id = NULL, processing_status = 'needs_review'
WHERE m.processing_status = 'matched'
  AND NOT EXISTS (
    SELECT 1 FROM public.enterprise_outreach_drafts AS d
    WHERE d.id = m.draft_id AND d.email = lower(btrim(m.sender_email))
  );
