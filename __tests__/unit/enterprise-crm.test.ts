import { crmAction, crmRead } from '@/lib/enterprise-crm';
import { readEnterpriseCrm, writeEnterpriseCrm } from '@/lib/services/enterprise-crm.service';
import type { TenantContext } from '@/lib/db';

const query = jest.fn();
jest.mock('@/lib/db', () => ({ withDb: async (_: unknown, fn: (db: unknown) => unknown) => fn({ query }) }));

const organizationId = '63567168-974a-42ad-8179-418ae3d0c88d';
const contactId = '8016d469-6119-4ad1-8934-7d8ea394481e';
const opportunityId = '9e5a8553-b657-447e-8b37-3e748e751467';
const ctx: TenantContext = {
  organizationId,
  userId: '11111111-1111-4111-8111-111111111111',
  groupId: '',
  role: 'organization_coordinator',
};
const read = { organizationId, page: 1 };
const action = { action: 'createContact' as const, organizationId, name: 'Test', contactType: 'lead' as const };

beforeEach(() => query.mockReset());

it('validates bounded reads and disallows consent, payment and arbitrary fields', () => {
  expect(crmRead.safeParse({ ...read, page: 10001 }).success).toBe(false);
  expect(crmRead.safeParse({ ...read, search: 'x'.repeat(101) }).success).toBe(false);
  expect(crmAction.safeParse({ ...action, marketing_opt_in: true }).success).toBe(false);
  expect(crmAction.safeParse({ ...action, monthlyFee: 10 }).success).toBe(false);
  expect(crmAction.safeParse({ ...action, name: '  ' }).success).toBe(false);
  expect(crmAction.parse({ ...action, name: '  Example  ' })).toMatchObject({ name: 'Example' });
});
it('rejects missing, wrong, and group scope including super-admin with no selected organization', async () => {
  for (const invalid of [
    { ...ctx, organizationId: undefined, role: 'super_admin' },
    { ...ctx, organizationId: contactId },
    { ...ctx, groupId: contactId },
    { ...ctx, role: 'support' },
  ] as TenantContext[]) {
    await expect(readEnterpriseCrm(invalid, read)).rejects.toThrow(/workspace/);
    await expect(writeEnterpriseCrm(invalid, action)).rejects.toThrow(/workspace/);
  }
  expect(query).not.toHaveBeenCalled();
});
it('fails closed without active Premium+ and denies writes for read-only context', async () => {
  query.mockResolvedValueOnce({ rows: [{ allowed: false }] });
  await expect(readEnterpriseCrm(ctx, read)).rejects.toThrow(/Premium\+/);
  await expect(writeEnterpriseCrm({ ...ctx, enterpriseReadOnly: true }, action)).rejects.toThrow(/read-only/);
  expect(query).toHaveBeenCalledTimes(1);
});
it('bounds contact reads and explicitly pins even super-admin SQL to the active organization', async () => {
  query
    .mockResolvedValueOnce({ rows: [{ allowed: true }] })
    .mockResolvedValueOnce({ rows: Array.from({ length: 26 }, (_, i) => ({ id: i })) });
  const result = await readEnterpriseCrm({ ...ctx, role: 'super_admin' }, { ...read, page: 2, search: 'Alice' });
  expect(result.items).toHaveLength(25);
  expect(result.hasNext).toBe(true);
  expect(query.mock.calls[1][0]).toContain('WHERE organization_id=$1');
  expect(query.mock.calls[1][1]).toEqual([organizationId, 'Alice', 26, 25]);
});
it('creates private organization contacts without marketing consent and records a note', async () => {
  query
    .mockResolvedValueOnce({ rows: [{ allowed: true }] })
    .mockResolvedValueOnce({ rows: [{ id: contactId, marketing_opt_in: false }] })
    .mockResolvedValueOnce({ rows: [] });
  expect(await writeEnterpriseCrm(ctx, action)).toMatchObject({ marketing_opt_in: false });
  expect(query.mock.calls[1][0]).toContain('false');
  expect(query.mock.calls[1][1][0]).toBe(organizationId);
  expect(query.mock.calls[2][1]).toEqual([contactId, ctx.userId]);
});
it('never creates an opportunity for a contact outside the workspace', async () => {
  query.mockResolvedValueOnce({ rows: [{ allowed: true }] }).mockResolvedValueOnce({ rows: [] });
  await expect(
    writeEnterpriseCrm(
      { ...ctx, role: 'super_admin' },
      { action: 'createOpportunity', organizationId, contactId, title: 'Enquiry' },
    ),
  ).rejects.toThrow(/Contact not found/);
  expect(query.mock.calls[1][0]).toContain('WHERE organization_id=$1 AND id=$2');
  expect(query.mock.calls[1][1].slice(0, 2)).toEqual([organizationId, contactId]);
  expect(query).toHaveBeenCalledTimes(2);
});
it('moves stages only on an opportunity linked to the selected contact and tenant', async () => {
  query
    .mockResolvedValueOnce({ rows: [{ allowed: true }] })
    .mockResolvedValueOnce({ rows: [{ id: opportunityId, stage: 'won' }] })
    .mockResolvedValueOnce({ rows: [] });
  expect(
    await writeEnterpriseCrm(ctx, {
      action: 'moveOpportunity',
      organizationId,
      contactId,
      opportunityId,
      stage: 'won',
    }),
  ).toMatchObject({ stage: 'won' });
  expect(query.mock.calls[1][0]).toContain('c.organization_id=$1 AND c.id=$2 AND o.id=$3');
  expect(query.mock.calls[1][1]).toEqual([organizationId, contactId, opportunityId, 'won']);
  expect(query.mock.calls[2][1]).toEqual([opportunityId, 'Stage changed to won', ctx.userId]);
});
