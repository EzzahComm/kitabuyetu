-- External notices stay separate from partner offers and group applications.
-- There are deliberately no tenant policies, publication triggers or seeded permissions.
CREATE TABLE private.opportunity_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  kind text NOT NULL CHECK (kind IN ('manual', 'rss', 'api')),
  endpoint text,
  notice_base text NOT NULL CHECK (notice_base LIKE 'https://%'),
  application_base text NOT NULL CHECK (application_base LIKE 'https://%'),
  permission_note text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'manual' OR endpoint IS NOT NULL),
  CHECK (NOT enabled OR btrim(permission_note) <> '')
);
CREATE UNIQUE INDEX opportunity_source_names ON private.opportunity_sources (lower(name));
CREATE UNIQUE INDEX opportunity_source_endpoints ON private.opportunity_sources (endpoint) WHERE endpoint IS NOT NULL;

CREATE TABLE private.opportunity_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES private.opportunity_sources(id),
  source_version integer NOT NULL CHECK (source_version > 0),
  external_id text NOT NULL CHECK (btrim(external_id) <> ''),
  kind text NOT NULL CHECK (kind IN ('grant','job')),
  title text NOT NULL CHECK (btrim(title) <> ''),
  issuer text NOT NULL CHECK (btrim(issuer) <> ''),
  notice_url text NOT NULL UNIQUE CHECK (notice_url LIKE 'https://%'),
  application_url text CHECK (application_url LIKE 'https://%'),
  location text NOT NULL,
  audience text NOT NULL,
  summary text NOT NULL,
  kenya_evidence text NOT NULL,
  closes_at timestamptz,
  state text NOT NULL CHECK (state IN ('pending_review','needs_evidence','blocked','approved','rejected')),
  flags text[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id,external_id),
  CHECK (state <> 'approved' OR (closes_at IS NOT NULL AND application_url IS NOT NULL
    AND btrim(kenya_evidence) <> '' AND cardinality(flags)=0))
);
CREATE INDEX opportunity_import_queue ON private.opportunity_imports (updated_at DESC, id);

-- A changed source invalidates earlier approvals, even after re-enabling it.
-- Expiry is evaluated at read time without waiting for a scheduler.
CREATE VIEW private.opportunity_queue WITH (security_invoker=true) AS
SELECT i.*, s.name AS source_name, s.enabled, s.version AS current_source_version,
  CASE WHEN i.state='rejected' THEN 'rejected'
       WHEN i.closes_at <= statement_timestamp() THEN 'expired'
       WHEN NOT s.enabled OR s.version <> i.source_version THEN 'needs_evidence'
       ELSE i.state END AS status
FROM private.opportunity_imports i JOIN private.opportunity_sources s ON s.id=i.source_id;

-- Keep the actor UUID even after account removal. Each edit or decision has a distinct revision.
CREATE TABLE private.opportunity_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES private.opportunity_sources(id),
  import_id uuid REFERENCES private.opportunity_imports(id),
  source_version integer NOT NULL,
  import_version integer,
  actor_id uuid NOT NULL,
  snapshot jsonb NOT NULL,
  action text NOT NULL CHECK (action IN ('source_created','source_updated','staged','revised','approved','rejected','reopened')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((import_id IS NULL) = (import_version IS NULL)),
  UNIQUE (import_id,import_version)
);
CREATE UNIQUE INDEX opportunity_source_history ON private.opportunity_history(source_id,source_version) WHERE import_id IS NULL;

-- Capture the exact facts and permissions that an editor saw. Queue reads return
-- only the action, actor, timestamp and reason, never the full revision history.
CREATE FUNCTION private.capture_opportunity_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.import_id IS NULL THEN
    SELECT to_jsonb(s) INTO STRICT NEW.snapshot FROM private.opportunity_sources s
      WHERE s.id=NEW.source_id AND s.version=NEW.source_version;
  ELSE
    SELECT to_jsonb(i) INTO STRICT NEW.snapshot FROM private.opportunity_imports i
      WHERE i.id=NEW.import_id AND i.source_id=NEW.source_id AND i.version=NEW.import_version;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.capture_opportunity_revision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER opportunity_history_snapshot BEFORE INSERT ON private.opportunity_history
  FOR EACH ROW EXECUTE FUNCTION private.capture_opportunity_revision();
CREATE TRIGGER opportunity_history_immutable BEFORE UPDATE OR DELETE ON private.opportunity_history
  FOR EACH ROW EXECUTE FUNCTION private.audit_logs_immutable();

ALTER TABLE private.opportunity_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.opportunity_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE private.opportunity_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.opportunity_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE private.opportunity_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.opportunity_history FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.opportunity_sources,private.opportunity_imports,private.opportunity_queue,private.opportunity_history
  FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_tenant') THEN
    REVOKE ALL ON private.opportunity_sources,private.opportunity_imports,private.opportunity_queue,private.opportunity_history
      FROM app_tenant;
  END IF;
END $$;
