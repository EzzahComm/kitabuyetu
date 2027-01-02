-- The private pay link is distinct from the public order reference and the
-- customer-generated submission id. Only staff can retrieve it.
ALTER TABLE public.enterprise_shop_orders ADD COLUMN payment_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE TABLE public.enterprise_shop_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 order_id uuid NOT NULL,
 reference text NOT NULL UNIQUE CHECK (reference ~ '^SF[A-F0-9]{10}$'),
 paybill text NOT NULL,
 amount integer NOT NULL CHECK(amount BETWEEN 1 AND 250000),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','failed','review','paid')),
 checkout_id text UNIQUE,
 merchant_id text,
 receipt text UNIQUE,
 c2b_receipt text UNIQUE,
 callback_code integer,
 created_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz,
 paid_at timestamptz,
 journal_id uuid UNIQUE REFERENCES public.organization_journal_entries(id),
 settled_at timestamptz,
 settlement_reference text,
 FOREIGN KEY (organization_id,order_id) REFERENCES public.enterprise_shop_orders(organization_id,id),
 CHECK ((state='paid')=(journal_id IS NOT NULL)),
 CHECK (state<>'paid' OR (receipt IS NOT NULL AND paid_at IS NOT NULL AND checkout_id IS NOT NULL AND merchant_id IS NOT NULL)),
 CHECK ((settled_at IS NULL AND settlement_reference IS NULL) OR (state='paid' AND settled_at IS NOT NULL AND length(trim(settlement_reference))>0 AND settlement_reference IS NOT NULL))
);
CREATE UNIQUE INDEX shop_one_active_collection ON public.enterprise_shop_payments(organization_id,order_id) WHERE state<>'failed';
CREATE INDEX shop_payment_sweep ON public.enterprise_shop_payments(checked_at,created_at) WHERE state='pending';
CREATE INDEX shop_payment_history ON public.enterprise_shop_payments(organization_id,order_id,created_at DESC);
ALTER TABLE public.enterprise_shop_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_shop_payments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_shop_payments FROM PUBLIC,anon,authenticated;
CREATE POLICY shop_payment_read ON public.enterprise_shop_payments FOR SELECT
 USING(organization_id=app_current_organization_id() AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'));
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 REVOKE ALL ON public.enterprise_shop_payments FROM app_tenant;
 GRANT SELECT ON public.enterprise_shop_payments TO app_tenant;
 END IF;
END $$;
