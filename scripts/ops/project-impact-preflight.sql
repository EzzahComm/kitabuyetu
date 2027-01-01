-- Read-only metadata check before Project Impact migrations 277 and 278.
-- Run only against an explicitly selected target. A SQL error is a STOP.
-- No result authorizes a migration, activation, data import or production release.
-- The effective reader must be superuser/BYPASSRLS so RLS cannot hide flag/ledger rows.
-- This requirement is not a grant instruction; use an existing approved admin read-only session.
WITH unfiltered_reader AS (
  SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) AS passed
),
dependency_tables AS (
  SELECT c.oid, c.relname, c.relrowsecurity
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r','p')
    AND c.relname IN ('group_projects','members','organizations','feature_flags',
                      'member_investment_shares','audit_logs','group_members','groups')
),
impact_objects AS (
  SELECT c.oid
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname='public'
    AND c.relname IN ('project_impact_indicators','project_impact_imports',
      'project_impact_values','project_impact_locations','project_impact_releases',
      'project_impact_imports_review_idx','project_impact_values_period_idx',
      'project_impact_values_import_idx','project_impact_locations_import_idx',
      'project_impact_values_report_range_idx','project_impact_releases_owner_idx')
),
helpers AS (
  SELECT p.oid, p.prosecdef, p.proname
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.pronargs=0
    AND p.proname IN ('app_current_group_id','app_current_user_id','app_current_role')
),
migration_ledger AS (
  SELECT count(*) AS n
  FROM supabase_migrations.schema_migrations
  WHERE version IN ('20261231202853','20261231204818')
    OR name IN ('277_project_impact_foundation','278_project_impact_reporting',
                '20261231202853_277_project_impact_foundation',
                '20261231204818_278_project_impact_reporting')
),
checks AS (
  SELECT 'postgres_17' AS gate, current_setting('server_version_num')::int / 10000 = 17 AS passed
  UNION ALL SELECT 'dependency_tables_and_rls', count(*)=8 AND coalesce(bool_and(relrowsecurity),false)
    FROM dependency_tables
  UNION ALL SELECT 'restricted_runtime_role', EXISTS(
    SELECT 1 FROM pg_roles r WHERE r.rolname='app_tenant'
      AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolcreaterole
      AND NOT EXISTS (SELECT 1 FROM pg_roles privileged
        WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole)
          AND pg_has_role(r.oid,privileged.oid,'MEMBER'))
  )
  UNION ALL SELECT 'tenant_context_helpers',
    count(*)=3 AND coalesce(bool_and(NOT prosecdef AND has_function_privilege('app_tenant',oid,'EXECUTE')),false)
    FROM helpers
  UNION ALL SELECT 'project_unique_group_id_pair', EXISTS(
    SELECT 1 FROM pg_index i
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='group_id'
    JOIN pg_attribute b ON b.attrelid=i.indrelid AND b.attname='id'
    WHERE i.indrelid=to_regclass('public.group_projects')
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
      AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2
      AND ((i.indkey[0]=a.attnum AND i.indkey[1]=b.attnum)
        OR (i.indkey[0]=b.attnum AND i.indkey[1]=a.attnum))
  )
  UNION ALL SELECT 'tenant_project_lock_and_read',
    coalesce(has_table_privilege('app_tenant',to_regclass('public.group_projects'),'SELECT'),false)
    AND coalesce(has_table_privilege('app_tenant',to_regclass('public.group_projects'),'UPDATE'),false)
  UNION ALL SELECT 'tenant_audit_insert',
    coalesce(has_table_privilege('app_tenant',to_regclass('public.audit_logs'),'INSERT'),false)
  UNION ALL SELECT 'impact_objects_absent', count(*)=0 FROM impact_objects
  UNION ALL SELECT 'impact_triggers_absent', NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('project_impact_review_guard','project_impact_release_transition')
  )
  UNION ALL SELECT 'impact_migrations_not_recorded', n=0 FROM migration_ledger
  UNION ALL SELECT 'unfiltered_metadata_reader', passed FROM unfiltered_reader
  UNION ALL SELECT 'impact_flags_absent', (SELECT passed FROM unfiltered_reader) AND NOT EXISTS(
    SELECT 1 FROM public.feature_flags WHERE key IN ('project_impact','project_impact_sharing')
  )
)
SELECT gate, coalesce(passed,false) AS passed FROM checks
UNION ALL
SELECT 'all_metadata_checks_passed', coalesce(bool_and(passed IS TRUE),false) FROM checks
ORDER BY gate;
