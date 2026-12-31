/** Disposable Postgres; the app_tenant role must have no bypass privileges. */
import { withDb, type TenantContext } from '@/lib/db';
import { projectImpactService, projectImpactEnabled } from '@/lib/services/project-impact.service';
import type { ImpactImportInput } from '@/lib/groups/project-impact';
import { createTestGroup, addGroupOfficer } from '../helpers/fixtures';
import { rawQuery } from '../helpers/db';
import { resetDatabase } from '../helpers/cleanup';

describe('Project Impact isolated tenant pilot', () => {
  let a: TenantContext, b: TenantContext, reviewer: TenantContext, member: TenantContext;
  let projectA: string, projectB: string;
  const definition = {
    code: 'demo_sales',
    version: 1,
    name: 'Synthetic sales',
    definition: 'Synthetic monthly sales',
    unit: 'KES',
    cadence: 'monthly' as const,
    aggregation: 'sum' as const,
    target: null,
    ownerLabel: 'Officer',
  };
  const batch: ImpactImportInput = {
    sourceLabel: 'Synthetic workbook',
    sourceVersion: '1',
    privacyReviewed: true,
    values: [
      {
        indicatorCode: 'demo_sales',
        indicatorVersion: 1,
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        value: '0',
        sourceRef: 'Synthetic row',
      },
      {
        indicatorCode: 'demo_sales',
        indicatorVersion: 1,
        periodStart: '2026-02-01',
        periodEnd: '2026-02-28',
        value: null,
        sourceRef: 'Synthetic blank',
      },
    ],
    locations: [
      {
        label: 'Synthetic market',
        region: 'Synthetic county',
        latitude: 0.123,
        longitude: 34.123,
        kind: 'activity_reference',
        precision: 'Town reference',
        confidence: 'low',
        publicSourceUrl: 'https://example.org/public-map',
        sourceRef: 'Synthetic venue',
      },
    ],
  };
  beforeAll(async () => {
    await resetDatabase();
    const aa = await createTestGroup('chairperson'),
      bb = await createTestGroup('chairperson');
    a = { groupId: aa.groupId, userId: aa.officerId, role: 'chairperson' };
    b = { groupId: bb.groupId, userId: bb.officerId, role: 'chairperson' };
    reviewer = {
      groupId: a.groupId,
      userId: await addGroupOfficer(a.groupId, a.userId, 'treasurer'),
      role: 'treasurer',
    };
    member = { groupId: a.groupId, userId: await addGroupOfficer(a.groupId, a.userId, 'member'), role: 'member' };
    const create = async (c: TenantContext) =>
      (
        await rawQuery<{ id: string }>('INSERT INTO group_projects(group_id,name) VALUES ($1,$2) RETURNING id', [
          c.groupId,
          'Synthetic project',
        ])
      )[0].id;
    projectA = await create(a);
    projectB = await create(b);
    await rawQuery(
      "INSERT INTO feature_flags(key,name,description,enabled,applies_to,rollout_pct,conditions) VALUES('project_impact','Project Impact','Synthetic test fixture',true,'group',100,$1::jsonb) ON CONFLICT(key) DO UPDATE SET enabled=true,applies_to='group',rollout_pct=100,conditions=EXCLUDED.conditions",
      [JSON.stringify({ group_ids: [a.groupId, b.groupId] })],
    );
  });
  afterAll(async () => {
    await rawQuery(
      "UPDATE feature_flags SET enabled=false,applies_to='group',conditions='{\"group_ids\":[]}'::jsonb WHERE key='project_impact'",
    );
    await resetDatabase();
  });
  it('uses app_tenant, rejects role drift and broad rollout', async () => {
    const role = await withDb(
      a,
      async (db) =>
        (await db.query('SELECT current_user AS role,rolbypassrls,rolsuper FROM pg_roles WHERE rolname=current_user'))
          .rows[0],
    );
    expect(role).toEqual({ role: 'app_tenant', rolbypassrls: false, rolsuper: false });
    expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(true);
    expect(await withDb(member, (db) => projectImpactEnabled(db, member))).toBe(false);
    expect(
      await withDb({ ...member, role: 'chairperson' }, (db) =>
        projectImpactEnabled(db, { ...member, role: 'chairperson' }),
      ),
    ).toBe(false);
    await rawQuery("UPDATE feature_flags SET applies_to='all' WHERE key='project_impact'");
    try {
      expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(false);
    } finally {
      await rawQuery("UPDATE feature_flags SET applies_to='group' WHERE key='project_impact'");
    }
  });
  it('stages, replays, reviews independently, and refuses duplicates or cross-tenant access', async () => {
    const indicator = await projectImpactService.createIndicator(a, projectA, definition);
    const staged = await projectImpactService.stage(a, projectA, batch);
    expect(staged.replayed).toBe(false);
    expect(await projectImpactService.stage(a, projectA, batch)).toEqual({
      id: staged.id,
      status: 'pending',
      replayed: true,
    });
    await expect(
      projectImpactService.stage(a, projectA, { ...batch, values: [{ ...batch.values[0], value: '1' }] }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(projectImpactService.review(a, projectA, staged.id, 'approved')).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(projectImpactService.page(b, projectA, 1)).rejects.toMatchObject({ statusCode: 404 });
    await expect(projectImpactService.review(b, projectB, staged.id, 'approved')).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(projectImpactService.page(member, projectA, 1)).rejects.toMatchObject({ statusCode: 403 });
    for (const table of [
      'project_impact_indicators',
      'project_impact_imports',
      'project_impact_values',
      'project_impact_locations',
    ]) {
      expect(await withDb(b, async (db) => (await db.query('SELECT * FROM ' + table)).rowCount)).toBe(0);
      expect(await withDb(member, async (db) => (await db.query('SELECT * FROM ' + table)).rowCount)).toBe(0);
    }
    // Composite FK prevents a foreign project on a same-group row, even with RLS-compatible group and actor.
    await expect(
      withDb(b, (db) =>
        db.query(
          "INSERT INTO project_impact_indicators(group_id,project_id,code,version,name,definition,unit,cadence,aggregation,owner_label,created_by) VALUES ($1,$2,'x',1,'X','X','KES','monthly','sum','Officer',$3)",
          [b.groupId, projectA, b.userId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
    expect((await projectImpactService.review(reviewer, projectA, staged.id, 'approved')).status).toBe('approved');
    const page = await projectImpactService.page(a, projectA, 1, staged.id);
    expect(page.indicators[0].id).toBe(indicator.id);
    expect(page.values.map((v) => v.value)).toEqual(['0.0000', null]);
    expect(page.locations[0].status).toBe('approved');
    expect((await projectImpactService.review(reviewer, projectA, staged.id, 'approved')).replayed).toBe(true);
    const duplicate = await projectImpactService.stage(a, projectA, { ...batch, sourceVersion: '2' });
    await expect(projectImpactService.review(reviewer, projectA, duplicate.id, 'approved')).rejects.toMatchObject({
      statusCode: 409,
    });
    expect((await projectImpactService.review(reviewer, projectA, duplicate.id, 'rejected')).status).toBe('rejected');
    await expect(
      withDb(a, (db) => db.query('UPDATE project_impact_values SET observed_value=7 WHERE group_id=$1', [a.groupId])),
    ).rejects.toMatchObject({ code: '42501' });
    // The service never posts project impact data into the financial ledger.
    expect(
      (
        await rawQuery<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries WHERE group_id=$1', [a.groupId])
      )[0].n,
    ).toBe(0);
  });
});
