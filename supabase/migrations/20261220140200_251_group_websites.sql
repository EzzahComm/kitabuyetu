CREATE TABLE public.group_websites (
  group_id uuid PRIMARY KEY REFERENCES public.groups(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug)<=80),
  linked_url text,
  enabled boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 0,
  draft jsonb,
  published jsonb,
  updated_at timestamptz
);
CREATE TABLE public.group_website_staff (
  group_id uuid NOT NULL REFERENCES public.group_websites(group_id) ON DELETE CASCADE,
  member_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('administrator','editor','store_manager','analyst')),
  PRIMARY KEY (group_id, member_id),
  FOREIGN KEY (group_id, member_id) REFERENCES public.group_members(group_id,member_id) ON DELETE CASCADE
);
CREATE TABLE public.group_website_views (
  group_id uuid NOT NULL REFERENCES public.group_websites(group_id) ON DELETE CASCADE,
  day date NOT NULL,
  views bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id,day)
);
CREATE TABLE public.group_website_orders (
  group_id uuid NOT NULL REFERENCES public.group_websites(group_id) ON DELETE CASCADE,
  reference text NOT NULL,
  item text NOT NULL,
  status text NOT NULL CHECK (status IN ('enquiry','confirmed','fulfilled','cancelled')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id,reference)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['group_websites','group_website_staff','group_website_views','group_website_orders'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated', t);
    EXECUTE format('CREATE POLICY group_scope ON public.%I USING (group_id=public.app_current_group_id()) WITH CHECK (group_id=public.app_current_group_id())', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
      -- Existing installations can grant broad DML through ALTER DEFAULT PRIVILEGES.
      EXECUTE format('REVOKE ALL ON public.%I FROM app_tenant',t);
      EXECUTE format('GRANT SELECT ON public.%I TO app_tenant',t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
    GRANT UPDATE (revision,draft,published,updated_at) ON public.group_websites TO app_tenant;
    GRANT INSERT,UPDATE,DELETE ON public.group_website_staff TO app_tenant;
    GRANT INSERT,UPDATE ON public.group_website_orders TO app_tenant;
  END IF;
END $$;
