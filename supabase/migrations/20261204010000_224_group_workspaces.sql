-- A NULL workspace is the full Kitabu Yetu workspace, including existing groups.
ALTER TABLE public.groups
  ADD COLUMN workspace_modules text[],
  ADD CONSTRAINT groups_workspace_modules_valid CHECK (
    workspace_modules IS NULL OR (
      cardinality(workspace_modules) BETWEEN 1 AND 8
      AND array_ndims(workspace_modules) = 1
      AND workspace_modules <@ ARRAY['welfare','loans','projects','savings','investments','meetings','outreach','programs']
      AND array_position(workspace_modules, NULL::text) IS NULL
    )
  );

CREATE TABLE public.group_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL CHECK (btrim(name) <> ''),
  description varchar(1000) NOT NULL DEFAULT '',
  budget numeric(14,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  due_date date,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'on_hold')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX group_projects_group_order ON public.group_projects (group_id, created_at DESC, id DESC);
ALTER TABLE public.group_projects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.group_projects FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_tenant') THEN
    REVOKE ALL ON public.group_projects FROM app_tenant;
    GRANT SELECT, INSERT, UPDATE ON public.group_projects TO app_tenant;
  END IF;
END $$;

CREATE POLICY group_projects_read ON public.group_projects FOR SELECT
  USING (group_id = (SELECT public.app_current_group_id()));

CREATE POLICY group_projects_insert ON public.group_projects FOR INSERT
  WITH CHECK (group_id = (SELECT public.app_current_group_id())
    AND (SELECT public.app_current_role()) IN ('chairperson', 'secretary', 'treasurer'));

CREATE POLICY group_projects_update ON public.group_projects FOR UPDATE
  USING (group_id = (SELECT public.app_current_group_id())
    AND (SELECT public.app_current_role()) IN ('chairperson', 'secretary', 'treasurer'))
  WITH CHECK (group_id = (SELECT public.app_current_group_id())
    AND (SELECT public.app_current_role()) IN ('chairperson', 'secretary', 'treasurer'));
