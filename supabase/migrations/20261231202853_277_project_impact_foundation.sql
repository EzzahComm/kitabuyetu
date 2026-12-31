-- Project Impact pilot. Reuses the group_projects owner and the existing flag
-- engine, with no activation, ledger writes or person-level records.
INSERT INTO public.feature_flags (key, name, description, enabled, rollout_pct, applies_to, conditions)
VALUES ('project_impact', 'Project Impact', 'Aggregate project indicators and reviewed evidence imports',
        false, 100, 'group', '{"group_ids":[]}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.project_impact_indicators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  project_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,49}$'),
  version integer NOT NULL CHECK (version BETWEEN 1 AND 10000),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  definition text NOT NULL CHECK (length(btrim(definition)) BETWEEN 1 AND 500),
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
  cadence text NOT NULL CHECK (cadence IN ('weekly','monthly','quarterly','annual','custom')),
  aggregation text NOT NULL CHECK (aggregation IN ('sum','latest','non_additive')),
  target numeric(16,4) CHECK (target IS NULL OR target BETWEEN -999999999999.9999 AND 999999999999.9999),
  owner_label text NOT NULL CHECK (length(btrim(owner_label)) BETWEEN 1 AND 80),
  created_by uuid NOT NULL REFERENCES public.members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(group_id,project_id,id),
  UNIQUE(group_id,project_id,code,version),
  FOREIGN KEY(group_id,project_id) REFERENCES public.group_projects(group_id,id) ON DELETE CASCADE
);

CREATE TABLE public.project_impact_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  project_id uuid NOT NULL,
  source_label text NOT NULL CHECK (length(btrim(source_label)) BETWEEN 1 AND 160),
  source_version text NOT NULL CHECK (length(btrim(source_version)) BETWEEN 1 AND 80),
  source_digest text NOT NULL CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  -- Aggregate or public reference data only. This is an officer attestation,
  -- not an individual beneficiary consent record or an authorization to publish.
  privacy_reviewed boolean NOT NULL CHECK (privacy_reviewed),
  created_by uuid NOT NULL REFERENCES public.members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES public.members(id),
  reviewed_at timestamptz,
  UNIQUE(group_id,project_id,id),
  UNIQUE(group_id,project_id,source_label,source_version),
  FOREIGN KEY(group_id,project_id) REFERENCES public.group_projects(group_id,id) ON DELETE CASCADE,
  CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
      OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL
          AND reviewed_by <> created_by AND reviewed_at IS NOT NULL))
);
CREATE INDEX project_impact_imports_review_idx
 ON public.project_impact_imports(group_id,project_id,status,created_at DESC,id DESC);

CREATE TABLE public.project_impact_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  project_id uuid NOT NULL,
  import_id uuid NOT NULL,
  indicator_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start AND period_end-period_start <= 366),
  observed_value numeric(16,4) CHECK (observed_value IS NULL OR observed_value BETWEEN -999999999999.9999 AND 999999999999.9999),
  source_ref text NOT NULL CHECK (length(btrim(source_ref)) BETWEEN 1 AND 120),
  UNIQUE(group_id,project_id,import_id,indicator_id,period_start,period_end),
  FOREIGN KEY(group_id,project_id,import_id) REFERENCES public.project_impact_imports(group_id,project_id,id) ON DELETE CASCADE,
  FOREIGN KEY(group_id,project_id,indicator_id) REFERENCES public.project_impact_indicators(group_id,project_id,id) ON DELETE CASCADE
);
CREATE INDEX project_impact_values_period_idx
 ON public.project_impact_values(group_id,project_id,indicator_id,period_start,period_end);
CREATE INDEX project_impact_values_import_idx
 ON public.project_impact_values(group_id,project_id,import_id);

-- Public-location references only, not individual records or exact household GPS.
CREATE TABLE public.project_impact_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  project_id uuid NOT NULL,
  import_id uuid NOT NULL,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  region text NOT NULL CHECK (length(btrim(region)) BETWEEN 1 AND 120),
  latitude numeric(6,3) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(6,3) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  kind text NOT NULL CHECK (kind IN ('activity_reference','community_reference','regional_reference')),
  precision text NOT NULL CHECK (length(btrim(precision)) BETWEEN 1 AND 80),
  confidence text NOT NULL CHECK (confidence IN ('low','medium')),
  public_source_url text NOT NULL CHECK (length(public_source_url) <= 500 AND public_source_url ~ '^https://'),
  source_ref text NOT NULL CHECK (length(btrim(source_ref)) BETWEEN 1 AND 120),
  UNIQUE(group_id,project_id,import_id,label,region),
  FOREIGN KEY(group_id,project_id,import_id) REFERENCES public.project_impact_imports(group_id,project_id,id) ON DELETE CASCADE
);
CREATE INDEX project_impact_locations_import_idx
 ON public.project_impact_locations(group_id,project_id,import_id);

-- Bind all tables to both the group and existing project. No anonymous or
-- Supabase Auth data API access; only restricted server-side app_tenant.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_impact_indicators','project_impact_imports','project_impact_values','project_impact_locations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated',t);
    EXECUTE format('CREATE POLICY impact_read ON public.%I FOR SELECT USING (group_id= (SELECT public.app_current_group_id()) AND (SELECT public.app_current_role()) IN (''chairperson'',''secretary'',''treasurer''))',t);
    IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM app_tenant',t);
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO app_tenant',t);
    END IF;
  END LOOP;
END $$;

CREATE POLICY impact_indicator_insert ON public.project_impact_indicators FOR INSERT
 WITH CHECK(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND created_by=(SELECT public.app_current_user_id()));
CREATE POLICY impact_import_insert ON public.project_impact_imports FOR INSERT
 WITH CHECK(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND created_by=(SELECT public.app_current_user_id()) AND status='pending');
CREATE POLICY impact_import_review ON public.project_impact_imports FOR UPDATE
 USING(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND status='pending' AND created_by<>(SELECT public.app_current_user_id()))
 WITH CHECK(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND status IN ('approved','rejected') AND reviewed_by=(SELECT public.app_current_user_id())
  AND created_by<>(SELECT public.app_current_user_id()));
DO $$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
   GRANT UPDATE(status,reviewed_by,reviewed_at) ON public.project_impact_imports TO app_tenant;
 END IF;
END $$;

CREATE POLICY impact_value_insert ON public.project_impact_values FOR INSERT
 WITH CHECK(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND EXISTS(SELECT 1 FROM public.project_impact_imports b
      WHERE b.group_id=project_impact_values.group_id AND b.project_id=project_impact_values.project_id
        AND b.id=project_impact_values.import_id AND b.status='pending'
        AND b.created_by=(SELECT public.app_current_user_id())));
CREATE POLICY impact_location_insert ON public.project_impact_locations FOR INSERT
 WITH CHECK(group_id=(SELECT public.app_current_group_id())
  AND (SELECT public.app_current_role()) IN ('chairperson','secretary','treasurer')
  AND EXISTS(SELECT 1 FROM public.project_impact_imports b
      WHERE b.group_id=project_impact_locations.group_id AND b.project_id=project_impact_locations.project_id
        AND b.id=project_impact_locations.import_id AND b.status='pending'
        AND b.created_by=(SELECT public.app_current_user_id())));

-- Protect overlapping approvals at the database boundary, including concurrent
-- reviews. The same project row lock is used by the service before staging
-- or reviewing. The trigger is an invoker (no bypass of the tenant policies).
CREATE FUNCTION public.project_impact_review_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public
AS $$
BEGIN
 IF OLD.status <> 'pending' OR NEW.status NOT IN ('approved','rejected') THEN
   RAISE EXCEPTION 'Impact import already reviewed' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM public.group_projects WHERE group_id=NEW.group_id AND id=NEW.project_id FOR NO KEY UPDATE;
 IF NEW.status='approved' AND NOT EXISTS (
    SELECT 1 FROM public.project_impact_values v
    WHERE v.group_id=NEW.group_id AND v.project_id=NEW.project_id AND v.import_id=NEW.id
 ) AND NOT EXISTS (
    SELECT 1 FROM public.project_impact_locations l
    WHERE l.group_id=NEW.group_id AND l.project_id=NEW.project_id AND l.import_id=NEW.id
 ) THEN
   RAISE EXCEPTION 'Impact import must contain evidence' USING ERRCODE='23514';
 END IF;
 IF NEW.status='approved' AND EXISTS (
    SELECT 1 FROM public.project_impact_values a
    JOIN public.project_impact_indicators ai ON ai.group_id=a.group_id AND ai.project_id=a.project_id AND ai.id=a.indicator_id
    JOIN public.project_impact_indicators bi ON bi.group_id=ai.group_id AND bi.project_id=ai.project_id AND bi.code=ai.code
    JOIN public.project_impact_values b ON b.group_id=bi.group_id AND b.project_id=bi.project_id AND b.indicator_id=bi.id
    WHERE a.group_id=NEW.group_id AND a.project_id=NEW.project_id AND a.import_id=NEW.id
      AND b.import_id=NEW.id AND a.id<b.id AND a.period_start<=b.period_end AND b.period_start<=a.period_end
 ) THEN
   RAISE EXCEPTION 'Overlapping indicator periods in the same import' USING ERRCODE='23P01';
 END IF;
 IF NEW.status='approved' AND EXISTS (
    SELECT 1 FROM public.project_impact_values incoming
    JOIN public.project_impact_indicators ii ON ii.group_id=incoming.group_id AND ii.project_id=incoming.project_id AND ii.id=incoming.indicator_id
    JOIN public.project_impact_indicators ai ON ai.group_id=ii.group_id AND ai.project_id=ii.project_id AND ai.code=ii.code
    JOIN public.project_impact_values approved ON approved.group_id=ai.group_id AND approved.project_id=ai.project_id AND approved.indicator_id=ai.id
    JOIN public.project_impact_imports prior ON prior.group_id=approved.group_id AND prior.project_id=approved.project_id AND prior.id=approved.import_id
    WHERE incoming.group_id=NEW.group_id AND incoming.project_id=NEW.project_id AND incoming.import_id=NEW.id
      AND prior.status='approved' AND approved.import_id<>NEW.id
      AND approved.period_start<=incoming.period_end AND approved.period_end>=incoming.period_start
 ) THEN
   RAISE EXCEPTION 'An approved indicator period overlaps this import' USING ERRCODE='23P01';
 END IF;
 IF NEW.status='approved' AND EXISTS (
   SELECT 1 FROM public.project_impact_locations incoming
   JOIN public.project_impact_locations prior ON prior.group_id=incoming.group_id AND prior.project_id=incoming.project_id
     AND lower(btrim(prior.label))=lower(btrim(incoming.label)) AND lower(btrim(prior.region))=lower(btrim(incoming.region))
   JOIN public.project_impact_imports b ON b.group_id=prior.group_id AND b.project_id=prior.project_id AND b.id=prior.import_id
   WHERE incoming.group_id=NEW.group_id AND incoming.project_id=NEW.project_id AND incoming.import_id=NEW.id
     AND ((prior.import_id<>NEW.id AND b.status='approved') OR (prior.import_id=NEW.id AND prior.id<incoming.id))
 ) THEN
   RAISE EXCEPTION 'A public location reference already exists in this or an approved import' USING ERRCODE='23P01';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_impact_review_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_impact_review_guard
 BEFORE UPDATE ON public.project_impact_imports
 FOR EACH ROW EXECUTE FUNCTION public.project_impact_review_guard();
