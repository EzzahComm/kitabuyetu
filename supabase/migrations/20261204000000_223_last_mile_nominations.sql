-- Each row is a complete, append-only nomination revision. Slots are spouse,
-- father-in-law, mother-in-law, then children 1 through 4.
CREATE TABLE public.last_mile_nominations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  member_id uuid NOT NULL,
  group_membership_id uuid NOT NULL,
  nominee_names varchar(120)[] NOT NULL,
  primary_slot smallint NOT NULL CHECK (primary_slot BETWEEN 1 AND 7),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (group_membership_id, group_id, member_id)
    REFERENCES public.group_members (id, group_id, member_id),
  CHECK (array_dims(nominee_names) IS NOT DISTINCT FROM '[1:7]'),
  CHECK (COALESCE(btrim(nominee_names[primary_slot]), '') <> '')
);

CREATE INDEX last_mile_nominations_history_idx
  ON public.last_mile_nominations (group_membership_id, recorded_at DESC, id DESC);

ALTER TABLE public.last_mile_nominations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.last_mile_nominations FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    REVOKE ALL ON public.last_mile_nominations FROM app_tenant;
    GRANT SELECT, INSERT ON public.last_mile_nominations TO app_tenant;
  END IF;
END $$;

CREATE POLICY last_mile_nominations_read_own ON public.last_mile_nominations
  FOR SELECT
  USING (group_id = (SELECT public.app_current_group_id())
     AND member_id = (SELECT public.app_current_user_id()));

CREATE POLICY last_mile_nominations_insert_own ON public.last_mile_nominations
  FOR INSERT
  WITH CHECK (group_id = (SELECT public.app_current_group_id())
     AND member_id = (SELECT public.app_current_user_id())
     AND EXISTS (
       SELECT 1 FROM public.group_members gm
       WHERE gm.id = last_mile_nominations.group_membership_id AND gm.status = 'active'
     ));
