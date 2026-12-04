-- The content agreed at issue time is also used for retries of the email job.
CREATE SEQUENCE public.billing_quotation_numbers;
CREATE TABLE public.billing_quotations (
  id uuid PRIMARY KEY,
  quotation_number text UNIQUE NOT NULL DEFAULT ('KY-QT-' || nextval('public.billing_quotation_numbers')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES public.members(id)
);
ALTER TABLE public.billing_quotations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_quotations FROM PUBLIC, anon, authenticated;
ALTER SEQUENCE public.billing_quotation_numbers OWNED BY public.billing_quotations.quotation_number;

-- Pending invoices from the previous recurring scheduler have no attachment.
-- Upgrade only jobs whose queued recipient still matches a schedule for the group.
UPDATE public.job_queue j
SET type = 'billing_document', payload = jsonb_build_object(
  'kind', 'invoice', 'id', i.id, 'recipient', jsonb_build_object(
    'email', j.payload->>'to', 'name', coalesce(j.payload->'vars'->>'recipientName','')
  ))
FROM public.invoices i
WHERE j.type='email_send' AND j.status='pending'
  AND j.payload->>'templateKey'='invoice' AND j.payload->>'referenceType'='invoice'
  AND j.payload->>'referenceId'=i.id::text AND j.payload->>'groupId'=i.group_id::text
  AND j.payload->'vars'->>'invoiceNumber'=i.invoice_number
  AND EXISTS (
    SELECT 1 FROM public.invoice_schedules s JOIN public.members m ON m.id=s.recipient_user_id
    WHERE s.group_id=i.group_id AND m.email=j.payload->>'to'
  );
