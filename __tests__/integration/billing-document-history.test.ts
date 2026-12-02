import { NextRequest } from 'next/server';
import { GET as groupList, POST as groupCopy } from '@/app/api/v1/billing/documents/history/route';
import {
  GET as enterpriseList,
  POST as enterpriseCopy,
} from '@/app/api/admin/organization/billing/documents/history/route';
import { GET as adminList } from '@/app/api/admin/billing/documents/history/route';
import { issueQuotation } from '@/lib/services/quotation.service';
import { createTestGroup, createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

it('scopes history and PDF requests to the selected client, including in a concurrent retry', async () => {
  await resetDatabase();
  try {
    const group = await createTestGroup();
    const org = await createTestOrganization();
    const groupHeaders = {
      'x-user-id': group.officerId,
      'x-role': 'treasurer',
      'x-permissions': 'billing.manage',
      'x-group-id': group.groupId,
    };
    const enterpriseHeaders = {
      'x-aud': 'backoffice',
      'x-user-id': org.coordinatorId,
      'x-platform-role': 'organization_coordinator',
      'x-organization-id': org.organizationId,
    };
    const adminHeaders = { 'x-aud': 'backoffice', 'x-user-id': group.officerId, 'x-platform-role': 'super_admin' };
    const req = (headers: Record<string, string>, path: string, body?: object) =>
      new NextRequest('http://localhost/api/' + path + '/documents/history', {
        headers,
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
      });
    const quote = {
      id: crypto.randomUUID(),
      client: 'Shared client name',
      email: 'same@example.test',
      terms: '',
      validUntil: '2028-04-30',
      items: [{ description: 'A service', quantity: 2, unitPrice: '51.25', plan: 'Monthly' }],
    };
    const groupNumber = await issueQuotation(
      { ...quote, account: { kind: 'group', id: group.groupId } },
      group.officerId,
    );
    const ent = {
      ...quote,
      id: crypto.randomUUID(),
      account: { kind: 'organization' as const, id: org.organizationId },
    };
    const entNumber = await issueQuotation(ent, group.officerId);
    await issueQuotation({ ...quote, id: crypto.randomUUID() }, group.officerId);
    const groupPath = 'v1/billing',
      orgPath = 'admin/organization/billing';
    const g = await (await groupList(req(groupHeaders, groupPath))).json();
    expect(g.data.documents).toEqual([expect.objectContaining({ number: groupNumber, amount: '102.50' })]);
    const e = await (await enterpriseList(req(enterpriseHeaders, orgPath))).json();
    expect(e.data.documents).toEqual([expect.objectContaining({ number: entNumber })]);
    const all = await (await adminList(req(adminHeaders, 'admin/billing'))).json();
    expect(all.data.documents).toHaveLength(3);
    expect((await adminList(req({ ...adminHeaders, 'x-platform-role': 'support' }, 'admin/billing'))).status).toBe(403);
    expect((await groupList(req({ ...groupHeaders, 'x-permissions': '' }, groupPath))).status).toBe(403);
    const copy = { kind: 'quotation', id: quote.id };
    expect((await enterpriseCopy(req(enterpriseHeaders, orgPath, copy))).status).toBe(404);
    expect((await groupCopy(req(groupHeaders, groupPath, { ...copy, id: ent.id }))).status).toBe(404);
    const copies = await Promise.all([
      groupCopy(req(groupHeaders, groupPath, copy)),
      groupCopy(req(groupHeaders, groupPath, copy)),
    ]);
    expect(copies.map((r) => r.status)).toEqual([202, 202]);
    expect(
      await rawQuery('SELECT id FROM job_queue WHERE dedup_key=$1', ['pdf-copy:quotation:' + quote.id]),
    ).toHaveLength(1);
  } finally {
    await resetDatabase();
  }
});
