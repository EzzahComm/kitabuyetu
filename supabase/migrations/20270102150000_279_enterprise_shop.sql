CREATE TABLE public.enterprise_shop_orders (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL,
 contact text NOT NULL CHECK(length(contact) BETWEEN 8 AND 20),
 notes text NOT NULL CHECK(length(notes)<=800),
 channel text NOT NULL CHECK(channel IN ('facebook','whatsapp','direct')),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 50),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','fulfilled','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,request_id)
);
CREATE INDEX enterprise_shop_queue ON public.enterprise_shop_orders(organization_id,created_at DESC);
CREATE TABLE public.enterprise_shop_photos (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 photo bytea NOT NULL CHECK(octet_length(photo) BETWEEN 1 AND 524288),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id)
);
ALTER TABLE public.enterprise_shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_shop_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_shop_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_shop_photos FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_shop_orders, public.enterprise_shop_photos FROM PUBLIC, anon, authenticated;
CREATE POLICY shop_staff ON public.enterprise_shop_orders
 USING(organization_id=app_current_organization_id() AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'));
CREATE POLICY shop_staff ON public.enterprise_shop_photos
 USING(organization_id=app_current_organization_id() AND current_setting('app.current_role',true) IN ('organization_coordinator','super_admin'));
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 REVOKE ALL ON public.enterprise_shop_orders,public.enterprise_shop_photos FROM app_tenant;
 GRANT SELECT,UPDATE(status,updated_at) ON public.enterprise_shop_orders TO app_tenant;
 GRANT SELECT,INSERT ON public.enterprise_shop_photos TO app_tenant;
 END IF;
END $$;
