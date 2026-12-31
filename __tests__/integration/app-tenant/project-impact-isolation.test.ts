/** Disposable Postgres; the app_tenant role must have no bypass privileges. */
import { withDb, type TenantContext } from '@/lib/db';
import { projectImpactService, projectImpactEnabled } from '@/lib/services/project-impact.service';
import type { ImpactImportInput } from '@/lib/groups/project-impact';
import { IMPACT_TEMPLATES } from '@/lib/groups/project-impact-templates';
import { readImpactReport } from '@/lib/services/project-impact-report.service';
import { projectImpactReleaseService } from '@/lib/services/project-impact-release.service';
import { readEnterpriseImpactRelease } from '@/lib/enterprise-integration/impact';
import type { EnterpriseIntegrationClient } from '@/lib/enterprise-integration/config';
import { createTestGroup, addGroupOfficer, createTestOrganization } from '../helpers/fixtures';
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
    // The standard registration fixture starts in pending verification.
    await rawQuery("UPDATE groups SET status='active',is_active=true,suspended_at=NULL WHERE id IN ($1,$2)", [
      a.groupId,
      b.groupId,
    ]);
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
    await rawQuery(
      "UPDATE feature_flags SET enabled=false,applies_to='group',conditions='{\"group_ids\":[]}'::jsonb WHERE key='project_impact_sharing'",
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
    // A stale token must not regain access when platform/group operators suspend a group,
    // disable its workspace, or deactivate the member account.
    await rawQuery("UPDATE groups SET status='suspended',suspended_at=now() WHERE id=$1", [a.groupId]);
    try {
      expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(false);
      await expect(projectImpactService.page(a, projectA, 1)).rejects.toMatchObject({ statusCode: 403 });
    } finally {
      await rawQuery("UPDATE groups SET status='active',suspended_at=NULL WHERE id=$1", [a.groupId]);
    }
    await rawQuery("UPDATE groups SET workspace_modules=ARRAY['savings']::text[] WHERE id=$1", [a.groupId]);
    try {
      expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(false);
    } finally {
      await rawQuery('UPDATE groups SET workspace_modules=NULL WHERE id=$1', [a.groupId]);
    }
    await rawQuery('UPDATE members SET is_active=false WHERE id=$1', [a.userId]);
    try {
      expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(false);
    } finally {
      await rawQuery('UPDATE members SET is_active=true WHERE id=$1', [a.userId]);
    }
    expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(true);
    await rawQuery("UPDATE feature_flags SET applies_to='all' WHERE key='project_impact'");
    try {
      expect(await withDb(a, (db) => projectImpactEnabled(db, a))).toBe(false);
    } finally {
      await rawQuery("UPDATE feature_flags SET applies_to='group' WHERE key='project_impact'");
    }
  });
  it('onboards two template types atomically, safely retries, and leaves observations and targets blank', async () => {
    const create = async (ctx: TenantContext) =>
      (
        await rawQuery<{ id: string }>('INSERT INTO group_projects(group_id,name) VALUES ($1,$2) RETURNING id', [
          ctx.groupId,
          'Synthetic onboarding',
        ])
      )[0].id;
    const wein = await create(a),
      water = await create(a),
      conflict = await create(a);
    await expect(projectImpactService.applyTemplate(b, wein, 'wein', 1)).rejects.toMatchObject({ statusCode: 404 });
    await expect(projectImpactService.applyTemplate(member, wein, 'wein', 1)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(projectImpactService.applyTemplate(a, wein, 'wein', 2)).rejects.toMatchObject({ statusCode: 422 });
    const results = await Promise.all([
      projectImpactService.applyTemplate(a, wein, 'wein', 1),
      projectImpactService.applyTemplate(a, wein, 'wein', 1),
    ]);
    expect(results.map((result) => result.createdCount).sort()).toEqual([0, 6]);
    expect(results.map((result) => result.replayed).sort()).toEqual([false, true]);
    // Partial adoption reuses matching immutable definitions.
    await projectImpactService.createIndicator(a, water, IMPACT_TEMPLATES[1].definitions[0]);
    expect(await projectImpactService.applyTemplate(a, water, 'water', 1)).toMatchObject({
      createdCount: 5,
      existingCount: 1,
    });
    for (const project of [wein, water]) {
      const page = await projectImpactService.page(a, project, 1);
      expect(page.indicators).toHaveLength(6);
      expect(page.indicators.every((i) => i.target === null)).toBe(true);
      expect(page.imports).toEqual([]);
      expect(page.values).toEqual([]);
      expect(page.locations).toEqual([]);
      expect((await readImpactReport(a, project, { from: '2026-01-01', to: '2026-12-31' })).included).toBe(0);
    }
    await projectImpactService.createIndicator(a, conflict, {
      ...IMPACT_TEMPLATES[0].definitions[1],
      definition: 'Different verified definition',
    });
    await expect(projectImpactService.applyTemplate(a, conflict, 'wein', 1)).rejects.toMatchObject({ statusCode: 409 });
    expect((await projectImpactService.page(a, conflict, 1)).indicators).toHaveLength(1);
    await rawQuery("UPDATE feature_flags SET enabled=false WHERE key='project_impact'");
    try {
      await expect(projectImpactService.applyTemplate(a, wein, 'wein', 1)).rejects.toMatchObject({ statusCode: 403 });
    } finally {
      await rawQuery("UPDATE feature_flags SET enabled=true WHERE key='project_impact'");
    }
    expect(
      (
        await rawQuery<{ n: number }>(
          "SELECT count(*)::int AS n FROM audit_logs WHERE group_id=$1 AND action='project_impact.template_applied' AND resource_id=$2",
          [a.groupId, wein],
        )
      )[0].n,
    ).toBe(1);
    expect(
      (
        await rawQuery<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries WHERE group_id=$1', [a.groupId])
      )[0].n,
    ).toBe(0);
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
  it('reports approved rows only and shares immutable snapshots only with the exact approved audience', async () => {
    const [{ id: project }] = await rawQuery<{ id: string }>(
      'INSERT INTO group_projects(group_id,name) VALUES($1,$2) RETURNING id',
      [a.groupId, 'Synthetic reporting project'],
    );
    const indicator = await projectImpactService.createIndicator(a, project, definition);
    const pending = await projectImpactService.stage(a, project, { ...batch, locations: [] });
    const range = { from: '2026-01-01', to: '2026-12-31' };
    expect((await readImpactReport(a, project, range)).included).toBe(0);
    await projectImpactService.review(reviewer, project, pending.id, 'approved');
    await projectImpactService.stage(a, project, {
      ...batch,
      sourceVersion: 'pending',
      locations: [],
      values: [{ ...batch.values[0], periodStart: '2026-04-01', periodEnd: '2026-04-30', value: '99' }],
    });
    expect((await readImpactReport(a, project, range)).series[0]).toMatchObject({
      summary: '0.0000',
      observed: 1,
      missing: 1,
    });
    await expect(readImpactReport(b, project, range)).rejects.toMatchObject({ statusCode: 404 });
    await expect(readImpactReport(member, project, range)).rejects.toMatchObject({ statusCode: 403 });
    const input = {
      projectId: project,
      range,
      indicatorIds: [indicator.id],
      audience: 'public' as const,
      organizationId: null,
      privacyReviewed: true as const,
    };
    expect((await projectImpactReleaseService.list(a, project)).enabled).toBe(false);
    await expect(projectImpactReleaseService.stage(a, input)).rejects.toMatchObject({ statusCode: 403 });
    await rawQuery(
      "INSERT INTO feature_flags(key,name,description,enabled,applies_to,rollout_pct,conditions) VALUES('project_impact_sharing','Project Impact sharing','Synthetic test fixture',true,'group',100,$1::jsonb) ON CONFLICT(key) DO UPDATE SET enabled=true,applies_to='group',rollout_pct=100,conditions=EXCLUDED.conditions",
      [JSON.stringify({ group_ids: [a.groupId] })],
    );
    const publicRelease = await projectImpactReleaseService.stage(a, input);
    expect((await projectImpactReleaseService.stage(a, input)).replayed).toBe(true);
    await expect(projectImpactReleaseService.publicArtifact(a, project, publicRelease.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(projectImpactReleaseService.change(a, project, publicRelease.id, 'approved')).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(projectImpactReleaseService.list(b, project)).rejects.toMatchObject({ statusCode: 404 });
    expect(await withDb(b, async (db) => (await db.query('SELECT * FROM project_impact_releases')).rowCount)).toBe(0);
    await expect(
      withDb(a, (db) =>
        db.query("UPDATE project_impact_releases SET payload='{}'::jsonb WHERE id=$1", [publicRelease.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await projectImpactReleaseService.change(reviewer, project, publicRelease.id, 'approved');
    expect(await projectImpactReleaseService.publicArtifact(a, project, publicRelease.id)).toMatchObject({
      audience: 'public',
      snapshot: { indicators: [{ summary: '0.0000' }] },
    });
    const { organizationId, coordinatorId } = await createTestOrganization({ seedMembership: false });
    const other = await createTestOrganization({ seedMembership: false });
    await rawQuery(
      "INSERT INTO organization_group_access(organization_id,group_id,access_level,granted_by,is_active,status) VALUES($1,$2,'read',$3,true,'approved')",
      [organizationId, a.groupId, coordinatorId],
    );
    const client: EnterpriseIntegrationClient = {
      organizationId,
      issuer: 'https://example.invalid',
      audience: 'test',
      jwksUrl: 'https://example.invalid/keys',
      clientId: 'test',
      subject: 'test',
      products: ['kitabu_yetu'],
      scopes: ['impact.read'],
      impactProjects: [{ groupId: a.groupId, projectId: project }],
    };
    const partner = await projectImpactReleaseService.stage(a, { ...input, audience: 'partner', organizationId });
    await expect(readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await projectImpactReleaseService.change(reviewer, project, partner.id, 'approved');
    expect(await readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).toMatchObject({
      id: partner.id,
      snapshot: { indicators: [{ summary: '0.0000' }] },
    });
    const [{ id: expired }] = await rawQuery<{ id: string }>(
      `INSERT INTO project_impact_releases(group_id,project_id,audience,organization_id,payload,source_digest,privacy_reviewed,created_by,created_at,expires_at,status,reviewed_by,reviewed_at)
       SELECT group_id,project_id,audience,organization_id,payload,source_digest,true,created_by,now()-interval '9 days',now()-interval '2 days','approved',reviewed_by,now()-interval '8 days'
       FROM project_impact_releases WHERE id=$1 RETURNING id`,
      [partner.id],
    );
    await expect(readEnterpriseImpactRelease(client, a.groupId, project, expired)).rejects.toMatchObject({
      statusCode: 404,
    });
    await rawQuery("UPDATE feature_flags SET enabled=false WHERE key='project_impact_sharing'");
    await expect(readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await rawQuery("UPDATE feature_flags SET enabled=true WHERE key='project_impact_sharing'");
    await rawQuery("UPDATE groups SET status='suspended',suspended_at=now() WHERE id=$1", [a.groupId]);
    try {
      await expect(readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).rejects.toMatchObject({
        statusCode: 404,
      });
    } finally {
      await rawQuery("UPDATE groups SET status='active',suspended_at=NULL WHERE id=$1", [a.groupId]);
    }
    await rawQuery("UPDATE groups SET workspace_modules=ARRAY['savings']::text[] WHERE id=$1", [a.groupId]);
    try {
      await expect(readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).rejects.toMatchObject({
        statusCode: 404,
      });
    } finally {
      await rawQuery('UPDATE groups SET workspace_modules=NULL WHERE id=$1', [a.groupId]);
    }
    await expect(
      readEnterpriseImpactRelease({ ...client, impactProjects: [] }, a.groupId, project, partner.id),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      readEnterpriseImpactRelease({ ...client, organizationId: other.organizationId }, a.groupId, project, partner.id),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(readEnterpriseImpactRelease(client, a.groupId, project, publicRelease.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(projectImpactReleaseService.publicArtifact(a, project, partner.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await projectImpactReleaseService.change(a, project, publicRelease.id, 'revoked');
    await expect(projectImpactReleaseService.publicArtifact(a, project, publicRelease.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await rawQuery('UPDATE organization_group_access SET is_active=false WHERE organization_id=$1 AND group_id=$2', [
      organizationId,
      a.groupId,
    ]);
    await expect(readEnterpriseImpactRelease(client, a.groupId, project, partner.id)).rejects.toMatchObject({
      statusCode: 404,
    });
  }, 30000);
});
