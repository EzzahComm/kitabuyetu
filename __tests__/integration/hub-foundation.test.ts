/** Run against the disposable migration-test database only. Roll everything back. */
import { pool } from '@/lib/db';
import type { PoolClient } from 'pg';

describe('Kitabu Yetu platform hub migration', () => {
  let db: PoolClient;

  beforeEach(async () => {
    db = await pool.connect();
    await db.query('BEGIN');
  });
  afterEach(async () => {
    try {
      await db.query('ROLLBACK');
    } finally {
      db.release();
    }
  });

  it('ships disabled, with only unapproved source candidates', async () => {
    const controls = await db.query('SELECT collection_enabled, public_enabled FROM kitabu_hub.controls');
    expect(controls.rows).toEqual([{ collection_enabled: false, public_enabled: false }]);
    const sources = await db.query('SELECT slug,state,enabled FROM kitabu_hub.sources ORDER BY slug');
    expect(sources.rows).toEqual([
      { slug: 'eu-funding', state: 'pending', enabled: false },
      { slug: 'reliefweb', state: 'pending', enabled: false },
      { slug: 'world-bank', state: 'pending', enabled: false },
    ]);
    expect((await db.query('SELECT id FROM kitabu_hub.visible_items')).rows).toEqual([]);
  });

  it('hides drafts, expired records and suspended sources even when public serving is enabled', async () => {
    const source = await db.query(
      `UPDATE kitabu_hub.sources SET state='approved', enabled=true,
       approved_at=now(), approved_by=gen_random_uuid(), rights_evidence='fixture'
       WHERE slug='reliefweb' RETURNING id`,
    );
    const sourceId = source.rows[0].id;
    await db.query(
      `INSERT INTO kitabu_hub.items
       (source_id, external_id, kind, title, summary, publisher_name, original_url, canonical_url,
        application_url, deadline_at, state, reviewed_by, reviewed_at, verified_at, rights_evidence, verification_evidence)
       SELECT $1, suffix, 'job', suffix, 'fixture', 'fixture', 'https://example.org/'||suffix,
        'https://example.org/'||suffix, 'https://example.org/'||suffix,
        now() + CASE WHEN suffix='expired' THEN interval '-1 day' ELSE interval '1 day' END,
        CASE WHEN suffix='draft' THEN 'review' ELSE 'published' END,
        gen_random_uuid(), now(), now(), 'fixture', 'fixture'
       FROM unnest(ARRAY['current','draft','expired']) AS t(suffix)`,
      [sourceId],
    );
    expect((await db.query('SELECT id FROM kitabu_hub.visible_items')).rows).toEqual([]);
    await db.query('UPDATE kitabu_hub.controls SET public_enabled=true');
    expect((await db.query('SELECT title FROM kitabu_hub.visible_items')).rows).toEqual([{ title: 'current' }]);
    await db.query("UPDATE kitabu_hub.sources SET enabled=false,state='suspended' WHERE id=$1", [sourceId]);
    expect((await db.query('SELECT title FROM kitabu_hub.visible_items')).rows).toEqual([]);
  });

  it('denies public API roles access to the private schema and forces RLS', async () => {
    const access = await db.query(
      "SELECT rolname, has_schema_privilege(rolname,'kitabu_hub','USAGE') AS access FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','app_tenant')",
    );
    expect(access.rows.length).toBeGreaterThanOrEqual(3);
    expect(access.rows.every((row) => !row.access)).toBe(true);
    const tables = await db.query(
      "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace='kitabu_hub'::regnamespace AND relkind='r'",
    );
    expect(tables.rows).toHaveLength(5);
    expect(tables.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true);
  });

  it('rejects publication without manual verification evidence', async () => {
    await expect(
      db.query(
        `INSERT INTO kitabu_hub.items (source_id,external_id,kind,title,summary,publisher_name,original_url,canonical_url,state)
       SELECT id,'unreviewed','news','Unreviewed','Fixture','Fixture','https://example.org/','https://example.org/','published'
       FROM kitabu_hub.sources WHERE slug='reliefweb'`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
