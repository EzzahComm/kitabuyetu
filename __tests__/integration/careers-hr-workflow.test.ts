import { createHmac, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { rawQuery } from './helpers/db';
import { createTestGroup } from './helpers/fixtures';
import { submitApplication, hireApplicant, updateApplicationStage } from '@/lib/services/careers.service';
import { createEmployee } from '@/lib/services/hr.service';
import { drainHrMail } from '@/lib/services/hr-mail';
import { recordHrDelivery, verifyHrEvent } from '@/lib/services/hr-delivery';
import { staffWork } from '@/lib/services/hr-staff-work';
import { applicationAction } from '@/lib/services/hr-workflow';
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

it('serializes concurrent submissions and hires, enforces approval, and rechecks reminders before sending', async () => {
  const sendMail = jest.fn().mockResolvedValue({ messageId: '<synthetic@example.invalid>', accepted: ['synthetic'] });
  (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
  const { officerId: actor } = await createTestGroup('secretary', { subscribed: false });
  const address = randomUUID() + '@example.invalid';
  const data = {
    jobSlug: 'workflow-' + randomUUID(),
    jobTitle: 'Engineer',
    applicantName: 'Synthetic Applicant',
    applicantEmail: address,
  };
  const start = new Date().toISOString();
  const apps = await Promise.all(Array.from({ length: 6 }, () => submitApplication(data)));
  const id = apps[0].id;
  expect(new Set(apps.map((a) => a.id)).size).toBe(1);
  expect(await rawQuery('SELECT kind FROM hr_mail_outbox WHERE application_id=$1', [id])).toEqual([
    { kind: 'application_receipt' },
  ]);
  await expect(applicationAction(actor, id, { action: 'approve', kind: 'offer' })).rejects.toMatchObject({
    statusCode: 409,
  });
  await updateApplicationStage(actor, id, { stage: 'offer' });
  await Promise.all([1, 2].map(() => applicationAction(actor, id, { action: 'approve', kind: 'offer' })));
  const manager = await createEmployee(actor, {
    firstName: 'Synthetic',
    lastName: 'Manager',
    email: randomUUID() + '@example.invalid',
    hireDate: '2026-01-01',
    employmentType: 'full_time',
  });
  const terms = {
    managerId: manager.id,
    hireDate: new Date().toISOString().slice(0, 10),
    employmentType: 'full_time' as const,
    acceptanceEvidence: 'Synthetic acceptance',
  };
  const hires = await Promise.all(Array.from({ length: 4 }, () => hireApplicant(actor, id, terms)));
  const eid = hires[0].employee.id;
  expect(new Set(hires.map((h) => h.employee.id)).size).toBe(1);
  expect(await rawQuery('SELECT count(*)::int AS count FROM hr_employees WHERE email=$1', [address])).toEqual([
    { count: 1 },
  ]);
  expect(
    await rawQuery(
      'SELECT count(*)::int AS count,count(distinct title)::int AS unique FROM hr_onboarding_tasks WHERE employee_id=$1',
      [eid],
    ),
  ).toEqual([{ count: 11, unique: 11 }]);
  expect(await rawQuery('SELECT kind FROM hr_mail_outbox WHERE application_id=$1 ORDER BY kind', [id])).toEqual([
    { kind: 'application_receipt' },
    { kind: 'employee_welcome' },
    { kind: 'offer' },
  ]);
  process.env.HR_SMTP_PROVIDER_PER_HOUR = '100';
  process.env.HR_MAIL_MODE = 'staging';
  process.env.HR_MAIL_PER_HOUR = '12';
  process.env.HR_MAIL_START_AT = start;
  process.env.HR_MAIL_TEST_RECIPIENTS = address;
  process.env.CAREERS_SMTP_PASSWORD = 'synthetic';
  process.env.HR_SMTP_PASSWORD = 'synthetic';
  await rawQuery("UPDATE hr_smtp_budget SET next_send_at=now() WHERE lane='hr'");
  await drainHrMail();
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(
    await rawQuery("SELECT status FROM hr_mail_outbox WHERE kind='application_receipt' AND application_id=$1", [id]),
  ).toEqual([{ status: 'accepted' }]);
  const receipt = await rawQuery<{ id: string }>(
    "SELECT id FROM hr_mail_outbox WHERE kind='application_receipt' AND application_id=$1",
    [id],
  );
  process.env.HR_DELIVERY_HMAC_SECRET = 'synthetic-hook-secret-for-test-only-12345';
  const raw = JSON.stringify({ eventId: randomUUID(), mailId: receipt[0].id, outcome: 'delivered' });
  const at = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', process.env.HR_DELIVERY_HMAC_SECRET)
    .update(at + '.' + raw)
    .digest('hex');
  expect(() => verifyHrEvent(raw, at, '0'.repeat(64))).toThrow();
  expect(() => verifyHrEvent(raw, '1000000000', signature)).toThrow();
  const event = verifyHrEvent(raw, at, signature);
  await Promise.all([recordHrDelivery(event), recordHrDelivery(event)]);
  expect(
    await rawQuery('SELECT count(*)::int AS events FROM hr_delivery_events WHERE event_id=$1', [event.eventId]),
  ).toEqual([{ events: 1 }]);
  expect(await rawQuery('SELECT status FROM hr_mail_outbox WHERE id=$1', [receipt[0].id])).toEqual([
    { status: 'delivered' },
  ]);
  await expect(staffWork(actor)).rejects.toMatchObject({ statusCode: 403 });
  await rawQuery('UPDATE hr_employees SET member_id=$2 WHERE id=$1', [manager.id, actor]);
  await rawQuery('INSERT INTO hr_vacancy_managers(job_slug,employee_id) VALUES($1,$2)', [data.jobSlug, manager.id]);
  const work = await staffWork(actor);
  expect(work.candidates.map((c) => c.id)).toEqual([id]);
  expect(work.tasks.every((t) => t.employee === 'Synthetic Applicant' || t.employee === 'Synthetic Manager')).toBe(
    true,
  );
  const old = await rawQuery<{ id: string }>(
    'SELECT id FROM hr_mail_outbox WHERE employee_id=$1 AND task_id IS NOT NULL ORDER BY available_at LIMIT 1',
    [eid],
  );
  await rawQuery(
    "UPDATE hr_mail_outbox SET available_at=now()+interval '1 day',last_attempt_at=null WHERE application_id=$1 OR employee_id=$2",
    [id, eid],
  );
  await rawQuery("UPDATE hr_mail_outbox SET available_at=now()-interval '1 hour' WHERE id=$1", [old[0].id]);
  await rawQuery("UPDATE hr_onboarding_tasks SET status='skipped' WHERE employee_id=$1", [eid]);
  await rawQuery("UPDATE hr_smtp_budget SET next_send_at=now() WHERE lane='hr'");
  await drainHrMail();
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(await rawQuery('SELECT status FROM hr_mail_outbox WHERE id=$1', [old[0].id])).toEqual([
    { status: 'cancelled' },
  ]);
  await rawQuery("UPDATE hr_mail_outbox SET status='sending',claimed_at=now()-interval '5 minutes' WHERE id=$1", [
    old[0].id,
  ]);
  await rawQuery("UPDATE hr_smtp_budget SET next_send_at=now() WHERE lane='hr'");
  await drainHrMail();
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(await rawQuery('SELECT status FROM hr_mail_outbox WHERE id=$1', [old[0].id])).toEqual([
    { status: 'needs_review' },
  ]);
});

it.each([
  [{ responseCode: 451, response: '451 retry-after: 900 seconds' }, 'queued', 'smtp_transient'],
  [{ responseCode: 550, command: 'RCPT TO', response: '5.1.1 unknown recipient' }, 'bounced', 'invalid_recipient'],
  [{ code: 'ETIMEDOUT' }, 'needs_review', 'acceptance_unknown'],
  [{ code: 'EAUTH', responseCode: 535 }, 'failed', 'sender_auth'],
])('records provider failures and applies retry, suppression and route policies', async (error, status, reason) => {
  const address = randomUUID() + '@example.invalid';
  process.env.HR_MAIL_MODE = 'staging';
  process.env.HR_MAIL_START_AT = new Date(Date.now() - 1000).toISOString();
  process.env.HR_MAIL_TEST_RECIPIENTS = address;
  process.env.HR_MAIL_PER_HOUR = '12';
  process.env.HR_SMTP_PROVIDER_PER_HOUR = '100';
  process.env.CAREERS_SMTP_PASSWORD = 'synthetic';
  const app = await submitApplication({
    jobSlug: randomUUID(),
    jobTitle: 'Synthetic',
    applicantName: 'Synthetic',
    applicantEmail: address,
  });
  const sendMail = jest.fn().mockRejectedValue(error);
  (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
  await rawQuery("DELETE FROM hr_mail_pauses WHERE route='careers'");
  await rawQuery("UPDATE hr_smtp_budget SET next_send_at=now() WHERE lane='hr'");
  await drainHrMail();
  const [result] = await rawQuery(
    "SELECT status,failure_code,available_at>now()+interval '899 seconds' AS honors_hint FROM hr_mail_outbox WHERE application_id=$1",
    [app.id],
  );
  expect(result).toMatchObject({ status, failure_code: reason });
  expect(sendMail).toHaveBeenCalledTimes(1);
  if (status === 'queued') expect(result.honors_hint).toBe(true);
  if (status === 'bounced')
    expect(
      await rawQuery(
        'SELECT s.address_digest FROM hr_mail_suppressions s JOIN hr_mail_outbox o USING(address_digest) WHERE application_id=$1',
        [app.id],
      ),
    ).toHaveLength(1);
  if (reason === 'sender_auth') {
    expect(await rawQuery("SELECT reason FROM hr_mail_pauses WHERE route='careers'")).toEqual([
      { reason: 'sender_auth' },
    ]);
    await rawQuery("DELETE FROM hr_mail_pauses WHERE route='careers'");
  }
});
