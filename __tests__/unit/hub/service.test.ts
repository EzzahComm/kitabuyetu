import { withAdminDb } from '@/lib/db';
import {
  approveHubSource,
  listVisibleHubItems,
  publishHubItem,
  setHubControls,
  suspendHubSource,
} from '@/lib/services/hub.service';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));

const query = jest.fn();
const actorId = '11111111-1111-4111-8111-111111111111';
const sourceId = '22222222-2222-4222-8222-222222222222';
const itemId = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  jest.resetAllMocks();
  (withAdminDb as jest.Mock).mockImplementation(async (fn) => fn({ query }));
});

describe('platform-owned hub service safeguards', () => {
  it('never opens a database connection for an enterprise or custom host', async () => {
    expect(await listVisibleHubItems('enterprise.kitabuyetu.co.ke', 'job')).toEqual([]);
    expect(await listVisibleHubItems('client.example.org', 'job')).toEqual([]);
    expect(withAdminDb).not.toHaveBeenCalled();
  });

  it('denies a non-platform actor before any source state can change', async () => {
    query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await expect(approveHubSource(actorId, sourceId, 'Permission evidence')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("platform_role = 'super_admin'");
  });

  it('rejects approval without rights evidence', async () => {
    await expect(approveHubSource(actorId, sourceId, '  ')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(withAdminDb).not.toHaveBeenCalled();
  });

  it('does not let a disabled source publish even with a platform reviewer', async () => {
    query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: actorId }] });
    query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await expect(publishHubItem(actorId, itemId, 'Publisher verified', 'Reuse checked')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('requires a reviewer explanation before toggling the platform controls', async () => {
    await expect(setHubControls(actorId, { collectionEnabled: true, publicEnabled: true }, ' ')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(withAdminDb).not.toHaveBeenCalled();
  });

  it('withdraws existing published items on suspension, with a review record', async () => {
    query.mockResolvedValue({ rowCount: 1, rows: [{ id: sourceId }] });
    await suspendHubSource(actorId, sourceId, 'Publisher withdrew permission');
    expect(query.mock.calls[2][0]).toContain("state = 'withdrawn'");
    expect(query.mock.calls[3][0]).toContain("'suspend_source'");
  });

  it('uses the restricted visibility projection and caps page size', async () => {
    query.mockResolvedValue({ rows: [] });
    await listVisibleHubItems('www.kitabuyetu.co.ke', 'job', 1000);
    expect(query.mock.calls[0][0]).toContain('FROM kitabu_hub.visible_items');
    expect(query.mock.calls[0][1]).toEqual(['job', 24]);
  });
});
