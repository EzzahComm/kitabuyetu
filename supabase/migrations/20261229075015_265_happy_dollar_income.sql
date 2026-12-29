-- Keep the invoice, provider payment and journal bound one-to-one.
ALTER TABLE public.dues_invoices
 ADD COLUMN happy_requested_at timestamptz,
 ADD COLUMN happy_payment_id uuid UNIQUE REFERENCES public.payments(id),
 ADD COLUMN happy_journal_id uuid UNIQUE REFERENCES public.journal_entries(id),
 ADD CONSTRAINT happy_payment_binding CHECK (
   (happy_payment_id IS NULL OR happy_requested_at IS NOT NULL) AND
   (happy_journal_id IS NULL OR happy_payment_id IS NOT NULL)
 );
