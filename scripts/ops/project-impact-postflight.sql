-- Read-only acceptance check after BOTH Project Impact migrations, BEFORE activation.
-- Run only against the explicitly selected database using an approved admin/read-only
-- session. Errors, missing rows or any false gate are STOP conditions.
-- Empty-table checks are intentional: do not run after any real pilot import.
-- The effective reader must be superuser/BYPASSRLS; FORCE RLS could otherwise hide records.
-- This requirement is not a grant instruction; use an existing approved admin read-only session.
WITH unfiltered_reader AS (
  SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) AS passed
),
expected(name) AS (
  VALUES ('project_impact_indicators'),('project_impact_imports'),
         ('project_impact_values'),('project_impact_locations'),('project_impact_releases')
),
relations AS (
  SELECT c.oid, c.relname, c.relacl, c.relowner, c.relrowsecurity,
         c.relforcerowsecurity
  FROM expected e
  JOIN pg_namespace n ON n.nspname='public'
  JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.name AND c.relkind='r'
),
expected_policies(name,policy,command) AS (
  VALUES ('project_impact_indicators','impact_read','r'),
         ('project_impact_indicators','impact_indicator_insert','a'),
         ('project_impact_imports','impact_read','r'),
         ('project_impact_imports','impact_import_insert','a'),
         ('project_impact_imports','impact_import_review','w'),
         ('project_impact_values','impact_read','r'),
         ('project_impact_values','impact_value_insert','a'),
         ('project_impact_locations','impact_read','r'),
         ('project_impact_locations','impact_location_insert','a'),
         ('project_impact_releases','impact_release_read','r'),
         ('project_impact_releases','impact_release_stage','a'),
         ('project_impact_releases','impact_release_change','w')
),
expected_triggers(table_name,trigger_name) AS (
  VALUES ('project_impact_imports','project_impact_review_guard'),
         ('project_impact_releases','project_impact_release_transition')
),
expected_indexes(table_name,index_name) AS (
  VALUES ('project_impact_imports','project_impact_imports_review_idx'),
         ('project_impact_values','project_impact_values_period_idx'),
         ('project_impact_values','project_impact_values_import_idx'),
         ('project_impact_locations','project_impact_locations_import_idx'),
         ('project_impact_values','project_impact_values_report_range_idx'),
         ('project_impact_releases','project_impact_releases_owner_idx')
),
checks AS (
  SELECT 'five_forced_rls_tables' AS gate,
    count(*)=5 AND coalesce(bool_and(relrowsecurity AND relforcerowsecurity),false) AS passed
    FROM relations
  UNION ALL SELECT 'restricted_runtime_role', EXISTS(
    SELECT 1 FROM pg_roles r WHERE r.rolname='app_tenant'
      AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolcreaterole
      AND NOT EXISTS (SELECT 1 FROM pg_roles privileged
        WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole)
          AND pg_has_role(r.oid,privileged.oid,'MEMBER'))
  )
  UNION ALL SELECT 'unfiltered_metadata_reader', passed FROM unfiltered_reader
  UNION ALL SELECT 'tenant_does_not_own_tables', count(*)=5 AND coalesce(bool_and(
    NOT pg_has_role('app_tenant',relowner,'MEMBER')
  ),false) FROM relations
  UNION ALL SELECT 'expected_policy_inventory',
    (SELECT count(*)=12 FROM pg_policy p JOIN relations r ON r.oid=p.polrelid)
    AND NOT EXISTS (
      SELECT 1 FROM expected_policies e WHERE NOT EXISTS (
        SELECT 1 FROM relations r JOIN pg_policy p ON p.polrelid=r.oid
        WHERE r.relname=e.name AND p.polname=e.policy AND p.polcmd::text=e.command
      )
    )
  UNION ALL SELECT 'no_anon_authenticated_or_public_privileges',
    count(*)=5 AND coalesce(bool_and(
      NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(r.relacl,acldefault('r',r.relowner))) a WHERE a.grantee=0)
      AND NOT EXISTS(
        SELECT 1 FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) grant_row
        WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND grant_row.grantee=0
      )
      AND NOT EXISTS(
        SELECT 1 FROM (VALUES ('anon'),('authenticated')) roles(role)
        WHERE has_table_privilege(role,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(role,r.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      )
    ),false) FROM relations r
  UNION ALL SELECT 'tenant_only_required_table_privileges',
    count(*)=5 AND coalesce(bool_and(
      has_table_privilege('app_tenant',oid,'SELECT') AND has_table_privilege('app_tenant',oid,'INSERT')
      AND NOT has_table_privilege('app_tenant',oid,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      AND NOT has_any_column_privilege('app_tenant',oid,'REFERENCES')
    ),false) FROM relations
  UNION ALL SELECT 'tenant_review_columns_exact',
    NOT EXISTS (
      SELECT 1 FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid
      WHERE a.attnum>0 AND NOT a.attisdropped
        AND has_column_privilege('app_tenant',r.oid,a.attnum,'UPDATE')
          IS DISTINCT FROM (
            (r.relname='project_impact_imports' AND a.attname IN ('status','reviewed_by','reviewed_at'))
            OR (r.relname='project_impact_releases' AND a.attname IN ('status','reviewed_by','reviewed_at','revoked_by','revoked_at'))
          )
    )
  UNION ALL SELECT 'review_triggers_invoker_and_not_public',
    NOT EXISTS(
      SELECT 1 FROM expected_triggers e WHERE NOT EXISTS(
        SELECT 1 FROM relations r
        JOIN pg_trigger t ON t.tgrelid=r.oid
        JOIN pg_proc p ON p.oid=t.tgfoid
        JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE r.relname=e.table_name AND t.tgname=e.trigger_name AND NOT t.tgisinternal
          AND t.tgenabled IN ('O','A') AND t.tgtype=19
          AND n.nspname='public' AND p.proname=e.trigger_name AND NOT p.prosecdef
          AND NOT pg_has_role('app_tenant',p.proowner,'MEMBER')
          AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
          AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0)
      )
    )
  UNION ALL SELECT 'reporting_indexes_ready', NOT EXISTS (
    SELECT 1 FROM expected_indexes e WHERE NOT EXISTS (
      SELECT 1 FROM relations r JOIN pg_index i ON i.indrelid=r.oid
      JOIN pg_class x ON x.oid=i.indexrelid
      WHERE r.relname=e.table_name AND x.relname=e.index_name AND i.indisvalid AND i.indisready
    )
  )
  UNION ALL SELECT 'two_exact_migrations_recorded',
    count(*)=2 AND count(*) FILTER (
      WHERE (version='20261231202853' AND name='277_project_impact_foundation')
         OR (version='20261231204818' AND name='278_project_impact_reporting')
    )=2
    FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261231202853','20261231204818')
       OR name IN ('277_project_impact_foundation','278_project_impact_reporting',
                   '20261231202853_277_project_impact_foundation','20261231204818_278_project_impact_reporting')
  UNION ALL SELECT 'both_flags_off_and_unallowlisted',
    count(*)=2 AND coalesce(bool_and((NOT enabled AND applies_to='group'
      AND rollout_pct=100 AND conditions='{"group_ids":[]}'::jsonb) IS TRUE),false)
    FROM public.feature_flags WHERE key IN ('project_impact','project_impact_sharing')
  UNION ALL SELECT 'no_impact_records',
     (SELECT passed FROM unfiltered_reader) AND NOT EXISTS(SELECT 1 FROM public.project_impact_indicators)
     AND NOT EXISTS(SELECT 1 FROM public.project_impact_imports)
     AND NOT EXISTS(SELECT 1 FROM public.project_impact_values)
     AND NOT EXISTS(SELECT 1 FROM public.project_impact_locations)
     AND NOT EXISTS(SELECT 1 FROM public.project_impact_releases)
)
SELECT gate, coalesce(passed,false) AS passed FROM checks
UNION ALL
SELECT 'all_postflight_checks_passed', coalesce(bool_and(passed IS TRUE),false) FROM checks
ORDER BY gate;
