import { NextRequest, NextResponse } from 'next/server';
const mockAuth = { groupId: 'group', userId: 'officer', role: 'chairperson' };
const page = jest.fn(async (..._args: unknown[]) => ({ enabled: true, project: { name: 'Synthetic' } }));
const applyTemplate = jest.fn(async (..._args: unknown[]) => ({ createdCount: 6, existingCount: 0, replayed: false }));
const stage = jest.fn(async (..._args: unknown[]) => ({ id: 'batch', status: 'pending', replayed: false }));
jest.mock('@/lib/auth/middleware', () => ({
  withOneOf: async (_req: unknown, roles: readonly string[], handler: (a: typeof mockAuth) => Promise<Response>) => {
    expect(roles).toEqual(['chairperson', 'secretary', 'treasurer']);
    try {
      return await handler(mockAuth);
    } catch {
      return NextResponse.json({ error: 'Denied or invalid' }, { status: 422 });
    }
  },
}));
jest.mock('@/lib/services/membership-guard', () => ({ assertAuthFresh: jest.fn() }));
jest.mock('@/lib/db', () => ({ withDb: jest.fn() }));
jest.mock('@/lib/services/project-impact.service', () => ({
  projectImpactService: {
    page: (...a: unknown[]) => page(...a),
    stage: (...a: unknown[]) => stage(...a),
    applyTemplate: (...a: unknown[]) => applyTemplate(...a),
  },
}));
const report = jest.fn(async (..._args: unknown[]) => ({ included: 0, series: [] }));
jest.mock('@/lib/services/project-impact-report.service', () => ({
  readImpactReport: (...a: unknown[]) => report(...a),
}));
import { GET, POST } from '@/app/api/v1/projects/impact/route';
const id = '10000000-0000-4000-8000-000000000001';
describe('Project Impact private HTTP entry point', () => {
  beforeEach(() => {
    page.mockClear();
    stage.mockClear();
    applyTemplate.mockClear();
  });
  it('sets no-store on protected reads and refuses malformed project IDs', async () => {
    const result = await GET(new NextRequest('https://localhost/api/v1/projects/impact?projectId=' + id));
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(page).toHaveBeenCalledWith(mockAuth, id, 1, undefined);
    const bad = await GET(new NextRequest('https://localhost/api/v1/projects/impact?projectId=bad'));
    expect(bad.status).toBe(422);
    expect(bad.headers.get('cache-control')).toBe('private, no-store');
  });
  it('validates the body before staging and rejects request-supplied group or personal columns', async () => {
    const batch = {
      sourceLabel: 'Synthetic',
      sourceVersion: '1',
      privacyReviewed: true,
      values: [
        {
          indicatorCode: 'sales',
          indicatorVersion: 1,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          value: '0',
          sourceRef: 'row',
        },
      ],
      locations: [],
    };
    const body = { action: 'stage', projectId: id, batch };
    const req = (x: unknown) =>
      new NextRequest('https://localhost/api/v1/projects/impact', { method: 'POST', body: JSON.stringify(x) });
    const result = await POST(req(body));
    expect(result.status).toBe(201);
    expect(stage).toHaveBeenCalledWith(mockAuth, id, batch);
    expect((await POST(req({ ...body, groupId: 'foreign' }))).status).toBe(422);
    expect(
      (await POST(req({ ...body, batch: { ...batch, values: [{ ...batch.values[0], phone: 'private' }] } }))).status,
    ).toBe(422);
    expect(stage).toHaveBeenCalledTimes(1);
  });
  it('applies only the selected version through the authenticated guard and no-store response', async () => {
    const body = {
      action: 'template',
      projectId: id,
      templateId: 'wein',
      templateVersion: 1,
      confirmDefinitionsOnly: true,
    };
    const req = (x: unknown) =>
      new NextRequest('https://localhost/api/v1/projects/impact', { method: 'POST', body: JSON.stringify(x) });
    const result = await POST(req(body));
    expect(result.status).toBe(201);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(applyTemplate).toHaveBeenCalledWith(mockAuth, id, 'wein', 1);
    const noConfirm = await POST(req({ ...body, confirmDefinitionsOnly: false }));
    expect(noConfirm.status).toBe(422);
    expect(noConfirm.headers.get('cache-control')).toBe('private, no-store');
    expect((await POST(req({ ...body, groupId: 'foreign' }))).status).toBe(422);
    expect(applyTemplate).toHaveBeenCalledTimes(1);
  });
  it('routes only bounded report windows through the existing private officer guard', async () => {
    const result = await GET(
      new NextRequest(
        'https://localhost/api/v1/projects/impact?projectId=' + id + '&view=report&from=2026-01-01&to=2026-12-31',
      ),
    );
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(report).toHaveBeenCalledWith(mockAuth, id, { from: '2026-01-01', to: '2026-12-31' });
    const bad = await GET(
      new NextRequest(
        'https://localhost/api/v1/projects/impact?projectId=' + id + '&view=report&from=2025-01-01&to=2026-12-31',
      ),
    );
    expect(bad.status).toBe(422);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
