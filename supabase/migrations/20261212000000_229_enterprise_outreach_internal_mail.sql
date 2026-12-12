ALTER TABLE public.enterprise_outreach_inbox_messages
  DROP CONSTRAINT enterprise_outreach_inbox_messages_processing_status_check,
  ADD CONSTRAINT enterprise_outreach_inbox_messages_processing_status_check
    CHECK (processing_status IN ('received','matched','needs_review','processed','ignored'));
