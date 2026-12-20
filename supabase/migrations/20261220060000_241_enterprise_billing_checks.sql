-- Null timestamps distinguish pre-migration attempts. Never re-query historical prompts.
ALTER TABLE public.enterprise_stk_attempts
 ADD COLUMN initiated_at timestamptz,
 ADD COLUMN checked_at timestamptz,
 ADD COLUMN outcome text CHECK (outcome IN ('pending','failed','confirmed','review')),
 ADD COLUMN receipt_number text REFERENCES public.enterprise_mpesa_receipts(receipt);
CREATE INDEX enterprise_pending_stk ON public.enterprise_stk_attempts(initiated_at)
 WHERE outcome='pending';
CREATE INDEX enterprise_attempt_invoice ON public.enterprise_stk_attempts(reference);
CREATE INDEX enterprise_receipt_invoice ON public.enterprise_mpesa_receipts(reference);
CREATE INDEX enterprise_attempt_receipt ON public.enterprise_stk_attempts(receipt_number);
ALTER TABLE public.enterprise_invoices
 ADD COLUMN subscription_id uuid REFERENCES public.organization_subscriptions(id),
 ADD COLUMN review_required boolean NOT NULL DEFAULT false;
CREATE INDEX enterprise_invoice_plan ON public.enterprise_invoices(subscription_id);
