import { withAdminDb } from '@/lib/db';
import { createOrganization } from '@/lib/services/admin-organizations.service';
import { recordEnterpriseReceipt } from '@/lib/services/enterprise-billing.service';
import { deliverPlatformEvent } from '@/lib/services/platform-delivery';
import { refreshCustomerHealth } from '@/lib/services/customer-health';
import { leadPreferences, scanLifecycle, sendLifecycle } from '@/lib/services/enterprise-whatsapp';
import { sendApprovedTemplate } from '@/lib/integrations/whatsapp-client';
import { operations } from '@/lib/services/enterprise-operations';
import { createOrgCoordinator } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

jest.mock('@/lib/integrations/whatsapp-client', () => ({
  isWhatsAppConfigured: () => true,
  sendApprovedTemplate: jest.fn(),
}));
const original = process.env;
afterEach(async () => {
  process.env = original;
  await resetDatabase();
});
it('traces one pilot through consent, assessment, payment replay, notifications and management reporting', async () => {
  await resetDatabase();
  process.env = {
    ...original,
    ENTERPRISE_PILOTS_ENABLED: 'true',
    CUSTOMER_HEALTH_ENABLED: 'true',
    WHATSAPP_LIFECYCLE_ENABLED: 'true',
    WHATSAPP_LIFECYCLE_SENDS: 'true',
    WHATSAPP_TEMPLATE_SENDS_ENABLED: 'true',
    WHATSAPP_LIFECYCLE_TEMPLATES: JSON.stringify({ 'receipt.en': 'test_receipt' }),
    PLATFORM_CLICKUP_ENABLED: 'true',
    PLATFORM_SLACK_ENABLED: 'true',
  };
  const admin = await createOrgCoordinator();
  const lead = await createOrgCoordinator();
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [admin]);
  await rawQuery('UPDATE members SET phone_verified=true,notify_whatsapp=true WHERE id=$1', [lead]);
  const { id } = await createOrganization({ name: 'Synthetic release', type: 'ngo' }, admin, {
    policy: 'pilot',
    plan: 'starter',
    terms: {},
  });
  await rawQuery("INSERT INTO organization_members(organization_id,member_id,org_role) VALUES($1,$2,'lead')", [
    id,
    lead,
  ]);
  await leadPreferences(id, lead, { billing: true, onboarding: false, language: 'en' });
  await refreshCustomerHealth();
  await rawQuery(
    `INSERT INTO enterprise_invoices(reference,organization_id,due_at,plan_type,amount)
 SELECT 'ENRELEASE',organization_id,trial_ends_at,'starter',100 FROM enterprise_coverage WHERE organization_id=$1`,
    [id],
  );
  for (let i = 0; i < 2; i++)
    await withAdminDb((db) => recordEnterpriseReceipt(db, 'ENRELEASE', 'SYNTHETIC9', 100, 'stk'));
  await scanLifecycle();
  const [message] = await rawQuery<{ id: string }>("SELECT id FROM enterprise_wa_messages WHERE milestone='receipt'");
  jest.mocked(sendApprovedTemplate).mockResolvedValue({ status: 'accepted', id: 'wamid.release' });
  await sendLifecycle(message);
  expect(sendApprovedTemplate).toHaveBeenCalledTimes(1);
  const clickup = jest.fn().mockResolvedValue(undefined),
    slack = jest.fn().mockResolvedValue(undefined);
  for (const item of await rawQuery<{ id: string }>('SELECT id FROM platform_integration_deliveries'))
    await deliverPlatformEvent(item, { clickup, slack });
  for (const adapter of [clickup, slack])
    expect(adapter.mock.calls.map(([d]) => d.event_type).sort()).toEqual([
      'customer.health_changed',
      'invoice.settled',
      'trial.started',
    ]);
  const summary = await operations(admin, 'super_admin', 30);
  expect(summary).toMatchObject({ customers: 1, missing: 0, settled: 1, receipts: '100.00', wa: { accepted: 1 } });
  expect(summary?.deliveries.every((d) => d.pending === 0)).toBe(true);
  expect(await operations(lead, 'organization_coordinator', 30)).toBeNull();
});
