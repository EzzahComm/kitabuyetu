CREATE TABLE public.safia_settlements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 payment_id uuid NOT NULL REFERENCES public.enterprise_shop_payments(id),
 amount integer NOT NULL CHECK(amount BETWEEN 1 AND 250000),
 destination text NOT NULL,
 maker uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 checker uuid,
 decided_at timestamptz,
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','rejected','sending','review','confirmed','settled')),
 request_id text UNIQUE,
 conversation text UNIQUE,
 payout_receipt text UNIQUE,
 confirmed_at timestamptz,
 journal_id uuid UNIQUE REFERENCES public.organization_journal_entries(id),
 CHECK(maker<>checker),
 CHECK((state='requested')=(checker IS NULL)),
 CHECK((state='settled')=(journal_id IS NOT NULL)),
 CHECK((state IN ('confirmed','settled'))=(payout_receipt IS NOT NULL))
);
CREATE UNIQUE INDEX safia_one_disbursement ON public.safia_settlements(payment_id) WHERE state<>'rejected';
ALTER TABLE public.safia_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safia_settlements FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.safia_settlements FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 REVOKE ALL ON public.safia_settlements FROM app_tenant;
 END IF;
END $$;
