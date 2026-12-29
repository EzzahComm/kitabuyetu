-- Archive billing metadata only. Existing payments and journals are immutable here.
DO $$ BEGIN
 LOCK TABLE public.dues_plans, public.dues_invoices, public.rotary_guest_pledges IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS (SELECT FROM public.rotary_guest_pledges WHERE voided_at IS NULL)
 OR EXISTS (SELECT FROM public.dues_invoices i JOIN public.dues_plans d ON d.id=i.plan_id
 WHERE d.rotary_kind='happy_dollar' AND i.voided_at IS NULL AND i.happy_journal_id IS NULL)
 THEN RAISE EXCEPTION 'Review legacy guest pledges or unsettled gifts before cutover'; END IF;
END $$;
CREATE TABLE public.rotary_gifts (
 id uuid PRIMARY KEY,
 group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
 membership_id uuid REFERENCES public.group_members(id),
 guest_id uuid,
 guest_name text,
 amount numeric(14,2) NOT NULL CHECK(amount>0),
 note text NOT NULL,
 method text NOT NULL CHECK(method IN ('cash','mpesa','pledge')),
 payment_id uuid UNIQUE REFERENCES public.payments(id),
 journal_id uuid UNIQUE REFERENCES public.journal_entries(id),
 legacy_invoice_id uuid UNIQUE REFERENCES public.dues_invoices(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((membership_id IS NOT NULL AND guest_id IS NULL AND guest_name IS NULL)
 OR (membership_id IS NULL AND guest_id IS NOT NULL AND guest_name IS NOT NULL AND length(trim(guest_name)) BETWEEN 1 AND 100)),
 CHECK (CASE WHEN method='cash' THEN payment_id IS NULL ELSE journal_id IS NULL OR payment_id IS NOT NULL END)
);
CREATE INDEX rotary_gift_history ON public.rotary_gifts(group_id,created_at DESC);
INSERT INTO public.rotary_gifts(id,group_id,membership_id,amount,note,method,payment_id,journal_id,legacy_invoice_id,created_at)
 SELECT i.id,i.group_id,i.membership_id,i.amount,i.description,'mpesa',i.happy_payment_id,i.happy_journal_id,i.id,i.issued_at
 FROM public.dues_invoices i JOIN public.dues_plans d ON d.id=i.plan_id AND d.group_id=i.group_id
 WHERE d.rotary_kind='happy_dollar' AND i.happy_journal_id IS NOT NULL;
UPDATE public.dues_invoices SET voided_at=now() WHERE id IN (SELECT legacy_invoice_id FROM public.rotary_gifts) AND voided_at IS NULL;
UPDATE public.dues_plans SET active=false WHERE rotary_kind='happy_dollar';
ALTER TABLE public.dues_plans ADD CONSTRAINT happy_dollar_retired CHECK (rotary_kind IS DISTINCT FROM 'happy_dollar' OR NOT active);
ALTER TABLE public.rotary_gifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotary_gifts FORCE ROW LEVEL SECURITY;
CREATE POLICY gift_scope ON public.rotary_gifts USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id());
REVOKE ALL ON public.rotary_gifts FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 GRANT SELECT,INSERT,UPDATE ON public.rotary_gifts TO app_tenant;
 END IF;
END $$;
ALTER TABLE public.rotary_gifts
 ADD COLUMN category text NOT NULL DEFAULT 'Happy Dollar',
 ADD COLUMN pledge_id uuid,
 ADD COLUMN withdrawn_at timestamptz,
 ADD CONSTRAINT gift_group_key UNIQUE(group_id,id),
 ADD FOREIGN KEY(group_id,pledge_id) REFERENCES public.rotary_gifts(group_id,id),
 ADD CHECK(method='pledge' OR withdrawn_at IS NULL),
 ADD CHECK(method<>'pledge' OR (payment_id IS NULL AND journal_id IS NULL AND pledge_id IS NULL));
