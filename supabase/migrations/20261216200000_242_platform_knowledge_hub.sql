-- Kitabu Yetu's own public knowledge/opportunity curation, NOT a tenant product.
-- Deliberately no tenant or PostgREST access, partner/HR foreign keys, jobs or
-- external requests. An explicitly reviewed future migration may add replication.
CREATE SCHEMA kitabu_hub;
REVOKE ALL ON SCHEMA kitabu_hub FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE kitabu_hub.controls (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  collection_enabled boolean NOT NULL DEFAULT false,
  public_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO kitabu_hub.controls DEFAULT VALUES;

CREATE TABLE kitabu_hub.sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  homepage text NOT NULL CHECK (homepage LIKE 'https://%'),
  documentation_url text CHECK (documentation_url LIKE 'https://%'),
  method text NOT NULL CHECK (method IN ('api', 'feed', 'notification', 'permitted_html')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','suspended')),
  enabled boolean NOT NULL DEFAULT false,
  rights_evidence text,
  approved_by uuid,
  approved_at timestamptz,
  CHECK (NOT enabled OR state = 'approved'),
  CHECK (state <> 'approved' OR
    (approved_by IS NOT NULL AND approved_at IS NOT NULL AND
     rights_evidence IS NOT NULL AND length(btrim(rights_evidence)) > 0))
);

CREATE TABLE kitabu_hub.items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES kitabu_hub.sources(id) ON DELETE RESTRICT,
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 300),
  kind text NOT NULL CHECK (kind IN ('job','grant','consultancy','tender','training','fellowship','event','webinar','news','research','toolkit')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 250),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 600),
  publisher_name text NOT NULL CHECK (length(publisher_name) BETWEEN 1 AND 200),
  original_url text NOT NULL CHECK (original_url LIKE 'https://%'),
  canonical_url text NOT NULL UNIQUE CHECK (canonical_url LIKE 'https://%'),
  application_url text CHECK (application_url LIKE 'https://%'),
  countries text[] NOT NULL DEFAULT '{}',
  themes text[] NOT NULL DEFAULT '{}',
  applicant_type text,
  source_published_at timestamptz,
  deadline_at timestamptz,
  rolling boolean NOT NULL DEFAULT false,
  event_starts_at timestamptz,
  event_ends_at timestamptz,
  observed_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  verification_evidence text,
  rights_evidence text,
  state text NOT NULL DEFAULT 'review' CHECK (state IN ('review','published','rejected','withdrawn','expired')),
  UNIQUE (source_id, external_id),
  CHECK (deadline_at IS NULL OR NOT rolling),
  CHECK ((event_starts_at IS NULL AND event_ends_at IS NULL) OR
         (event_starts_at IS NOT NULL AND event_ends_at IS NOT NULL AND event_starts_at < event_ends_at)),
  CHECK (state <> 'published' OR (
    reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND verified_at IS NOT NULL
    AND verification_evidence IS NOT NULL AND length(btrim(verification_evidence)) > 0
    AND rights_evidence IS NOT NULL AND length(btrim(rights_evidence)) > 0
    AND (kind IN ('news','research','toolkit') OR application_url IS NOT NULL)
    AND (kind IN ('event','webinar','news','research','toolkit') OR deadline_at IS NOT NULL OR rolling)
    AND (kind NOT IN ('event','webinar') OR event_ends_at IS NOT NULL)
  ))
);

CREATE INDEX hub_items_review_idx ON kitabu_hub.items (state, observed_at DESC);
CREATE INDEX hub_items_public_idx ON kitabu_hub.items (kind, source_published_at DESC, id) WHERE state = 'published';

CREATE TABLE kitabu_hub.ingestion_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES kitabu_hub.sources(id) ON DELETE RESTRICT,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running','succeeded','failed')),
  received integer NOT NULL DEFAULT 0 CHECK (received >= 0),
  accepted integer NOT NULL DEFAULT 0 CHECK (accepted >= 0 AND accepted <= received),
  error_code text CHECK (length(error_code) <= 100),
  CHECK (finished_at IS NULL OR finished_at >= started_at)
);

CREATE TABLE kitabu_hub.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid REFERENCES kitabu_hub.sources(id) ON DELETE RESTRICT,
  item_id uuid REFERENCES kitabu_hub.items(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('approve_source','suspend_source','publish_item','reject_item','withdraw_item','set_controls')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source_id IS NOT NULL AND item_id IS NULL AND action IN ('approve_source','suspend_source'))
      OR (source_id IS NULL AND item_id IS NOT NULL AND action IN ('publish_item','reject_item','withdraw_item'))
      OR (source_id IS NULL AND item_id IS NULL AND action = 'set_controls'))
);

-- The only representation intended for future public serving. No review,
-- source policy or internal workflow data is exposed by this projection.
-- A disabled source, stale rolling listing, or elapsed deadline is hidden even
-- if the worker has stopped. The public feature is disabled by default.
CREATE VIEW kitabu_hub.visible_items WITH (security_invoker = true) AS
SELECT i.id, i.kind, i.title, i.summary, i.publisher_name, i.original_url,
       i.application_url, i.countries, i.themes, i.applicant_type,
       i.source_published_at, i.deadline_at, i.rolling, i.event_starts_at,
       i.event_ends_at, i.verified_at
FROM kitabu_hub.items i
JOIN kitabu_hub.sources s ON s.id = i.source_id
JOIN kitabu_hub.controls c ON c.singleton AND c.public_enabled
WHERE i.state = 'published' AND s.state = 'approved' AND s.enabled
  AND (i.deadline_at IS NULL OR i.deadline_at > statement_timestamp())
  AND (i.event_ends_at IS NULL OR i.event_ends_at > statement_timestamp())
  AND (NOT i.rolling OR i.verified_at > statement_timestamp() - interval '7 days');

-- RLS defense in depth: the platform admin DB connection is the only existing
-- access path; no policies confer access to tenant roles. Supabase's public
-- schema default grants do not apply here, and explicit revocations guard
-- against default privileges in a customized installation.
ALTER TABLE kitabu_hub.controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.controls FORCE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.sources FORCE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.items FORCE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.ingestion_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.ingestion_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitabu_hub.reviews FORCE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA kitabu_hub FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    REVOKE ALL ON SCHEMA kitabu_hub FROM app_tenant;
    REVOKE ALL ON ALL TABLES IN SCHEMA kitabu_hub FROM app_tenant;
  END IF;
END $$;

-- Candidates only. API documentation is not a grant of reuse rights.
INSERT INTO kitabu_hub.sources (slug,name,homepage,documentation_url,method) VALUES
  ('reliefweb','ReliefWeb','https://reliefweb.int/','https://apidoc.reliefweb.int/','api'),
  ('eu-funding','EU Funding & Tenders Portal','https://ec.europa.eu/info/funding-tenders/opportunities/portal','https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/support/apis','api'),
  ('world-bank','World Bank Documents & Reports','https://documents.worldbank.org/','https://documents.worldbank.org/en/publication/documents-reports/api','api');
