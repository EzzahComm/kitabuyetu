import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { assignOrganizationPlan } from '@/lib/services/organization-plan.service';
import {
  leadPreferences,
  scanLifecycle,
  sendLifecycle,
  lifecycleStatus,
  stopLifecycle,
} from '@/lib/services/enterprise-whatsapp';
import { sendApprovedTemplate } from '@/lib/integrations/whatsapp-client';
import { normalizePhone } from '@/lib/utils/phone';

jest.mock('@/lib/integrations/whatsapp-client', () => ({
  isWhatsAppConfigured: () => true,
  sendApprovedTemplate: jest.fn(),
}));
const send = jest.mocked(sendApprovedTemplate);
const original = process.env;
beforeEach(async () => {
  process.env = {
    ...original,
    WHATSAPP_LIFECYCLE_ENABLED: 'true',
    WHATSAPP_LIFECYCLE_SENDS: 'true',
    WHATSAPP_TEMPLATE_SENDS_ENABLED: 'true',
    WHATSAPP_LIFECYCLE_TEMPLATES: JSON.stringify({
      'welcome.en': 'ky_welcome',
      'receipt.en': 'ky_receipt',
      'final.en': 'ky_final',
    }),
  };
  send.mockReset();
  await resetDatabase();
});
afterEach(() => {
  process.env = original;
});
afterAll(resetDatabase);

async function fixture() {
  const { organizationId: org, coordinatorId: user } = await createTestOrganization();
  await assignOrganizationPlan(org, 'starter', user);
  const [{ phone }] = await rawQuery<{ phone: string }>(
    'UPDATE members SET phone_verified=true,notify_whatsapp=true WHERE id=$1 RETURNING phone',
    [user],
  );
  await rawQuery(
    "UPDATE enterprise_coverage SET trial_policy='pilot',trial_days=60,invoice_lead_days=5,grace_days=5,trial_started_at=now(),trial_ends_at=now()+interval '60 days' WHERE organization_id=$1",
    [org],
  );
  return { org, user, phone: normalizePhone(phone) };
}
const consent = { billing: true, onboarding: true, language: 'en' } as const;
const messages = () =>
  rawQuery<{ id: string; status: string; milestone: string }>(
    'select id,status,milestone from enterprise_wa_messages order by created_at',
  );

it('separates platform sends from the wallet and reconciles duplicates and delayed delivery statuses', async () => {
  const { org, user, phone } = await fixture();
  await scanLifecycle();
  expect(await messages()).toHaveLength(0);
  await leadPreferences(org, user, consent);
  await Promise.all([scanLifecycle(), scanLifecycle()]);
  const [{ id }] = await messages();
  send.mockResolvedValue({ status: 'accepted', id: 'wamid.test' });
  await Promise.all([sendLifecycle({ id }), sendLifecycle({ id })]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: phone, name: 'ky_welcome' }));
  expect(await rawQuery('select id from communications.intents')).toHaveLength(0);
  const event = { id: 'wamid.test', recipient_id: phone, timestamp: '123', status: 'read' as const };
  expect(await lifecycleStatus({ ...event, recipient_id: '254711111111' })).toBe(false);
  await lifecycleStatus(event);
  await lifecycleStatus({ ...event, status: 'sent' });
  expect((await messages())[0].status).toBe('read');
  await stopLifecycle({ from: phone, text: { body: ' STOP ' } });
  expect(await leadPreferences(org, user)).toMatchObject({ billing: false, onboarding: false });
});

it('rechecks consent, suppresses stale expiry reminders and uses settled invoices for receipts', async () => {
  const { org, user } = await fixture();
  await leadPreferences(org, user, consent);
  await scanLifecycle();
  const [first] = await messages();
  await leadPreferences(org, user, { ...consent, onboarding: false });
  await sendLifecycle({ id: first.id });
  expect(send).not.toHaveBeenCalled();
  await rawQuery("UPDATE enterprise_coverage SET trial_ends_at=now()+interval '12 hours' WHERE organization_id=$1", [
    org,
  ]);
  await scanLifecycle();
  const final = (await messages())[1];
  expect(final.milestone).toBe('final');
  await rawQuery("UPDATE enterprise_coverage SET paid_until=now()+interval '30 days' WHERE organization_id=$1", [org]);
  await sendLifecycle({ id: final.id });
  expect(send).not.toHaveBeenCalled();
  await rawQuery(
    "INSERT INTO enterprise_invoices(reference,organization_id,due_at,plan_type,amount,received,settled_at) VALUES('ENUT1',$1,now(),'starter',100,100,now())",
    [org],
  );
  await rawQuery('UPDATE enterprise_wa_preferences SET scan_at=now()');
  await scanLifecycle();
  expect((await messages())[2].milestone).toBe('receipt');
});

it('retries a confirmed throttle but never automatically repeats an ambiguous send', async () => {
  const { org, user, phone } = await fixture();
  await leadPreferences(org, user, consent);
  await scanLifecycle();
  const [{ id }] = await messages();
  send.mockResolvedValueOnce({ status: 'rejected', rateLimited: true }).mockResolvedValueOnce({ status: 'unknown' });
  await expect(sendLifecycle({ id })).rejects.toThrow(/rate limit/);
  await sendLifecycle({ id });
  await sendLifecycle({ id });
  expect(send).toHaveBeenCalledTimes(2);
  expect((await messages())[0].status).toBe('unknown');
  await lifecycleStatus({
    id: 'wamid.late',
    biz_opaque_callback_data: 'ky:' + id,
    recipient_id: phone,
    timestamp: '123',
    status: 'delivered',
  });
  expect((await messages())[0].status).toBe('delivered');
});

it('requires an active lead with verified phone and stops delivery after role revocation', async () => {
  const { org, user } = await fixture();
  const other = await createTestOrganization();
  await expect(leadPreferences(other.organizationId, user, consent)).rejects.toThrow(/lead/);
  await rawQuery('UPDATE members SET phone_verified=false WHERE id=$1', [user]);
  await expect(leadPreferences(org, user, consent)).rejects.toThrow(/Verify/);
  await rawQuery('UPDATE members SET phone_verified=true WHERE id=$1', [user]);
  await leadPreferences(org, user, consent);
  await scanLifecycle();
  const [{ id }] = await messages();
  await rawQuery("UPDATE organization_members SET org_role='staff' WHERE organization_id=$1", [org]);
  await sendLifecycle({ id });
  expect(send).not.toHaveBeenCalled();
  expect((await messages())[0].status).toBe('cancelled');
});
