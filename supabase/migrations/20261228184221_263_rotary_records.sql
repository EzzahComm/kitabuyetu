CREATE TABLE public.rotary_profiles (
  group_id uuid NOT NULL,
  member_id uuid NOT NULL,
  classification text CHECK (length(classification) BETWEEN 1 AND 100),
  induction_date date,
  rotary_number text CHECK (rotary_number ~ '^[0-9]{1,20}$'),
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id,member_id),
  UNIQUE (group_id,rotary_number),
  FOREIGN KEY (group_id,member_id) REFERENCES public.group_members(group_id,member_id)
);

-- The starting year identifies the July through June term. No permission changes.
CREATE TABLE public.rotary_terms (
  group_id uuid NOT NULL,
  start_year integer NOT NULL CHECK (start_year BETWEEN 1905 AND 9998),
  office text NOT NULL CHECK (office IN ('President','President-elect','Vice President','Secretary','Treasurer','Sergeant-at-Arms')),
  member_id uuid NOT NULL,
  PRIMARY KEY (group_id,start_year,office),
  FOREIGN KEY (group_id,member_id) REFERENCES public.group_members(group_id,member_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rotary_profiles','rotary_terms'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_only ON public.%I USING (group_id=public.app_current_group_id()) WITH CHECK (group_id=public.app_current_group_id())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO service_role',t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO app_tenant',t);
    END IF;
  END LOOP;
END $$;
