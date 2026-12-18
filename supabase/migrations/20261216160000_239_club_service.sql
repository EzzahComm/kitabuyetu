-- Committees and dated volunteer shifts share a roster. Titles confer no account rights.
CREATE TABLE public.club_rosters (
  group_id uuid NOT NULL REFERENCES public.groups(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('committee','shift')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  starts_at timestamptz,
  capacity integer,
  archived boolean NOT NULL DEFAULT false,
  PRIMARY KEY (group_id,id),
  UNIQUE (group_id,id,kind),
  CHECK ((kind='committee' AND starts_at IS NULL AND capacity IS NULL)
      OR (kind='shift' AND starts_at IS NOT NULL AND capacity IS NOT NULL AND capacity BETWEEN 1 AND 10000))
);
CREATE UNIQUE INDEX club_rosters_active_title ON public.club_rosters
  (group_id,lower(title),coalesce(starts_at,'-infinity'::timestamptz)) WHERE NOT archived;

CREATE TABLE public.club_assignments (
  group_id uuid NOT NULL,
  roster_id uuid NOT NULL,
  kind text NOT NULL,
  member_id uuid NOT NULL,
  position text NOT NULL,
  -- NULL pending, zero absent, positive minutes confirmed.
  minutes integer CHECK (minutes BETWEEN 0 AND 1440),
  PRIMARY KEY (group_id,roster_id,member_id),
  FOREIGN KEY (group_id,roster_id,kind) REFERENCES public.club_rosters(group_id,id,kind),
  FOREIGN KEY (group_id,member_id) REFERENCES public.group_members(group_id,member_id),
  CHECK ((kind='committee' AND position IN ('chair','secretary','member') AND minutes IS NULL)
      OR (kind='shift' AND position='volunteer'))
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['club_rosters','club_assignments'] LOOP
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
