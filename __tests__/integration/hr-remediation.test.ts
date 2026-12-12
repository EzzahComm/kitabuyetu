import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { GET as resumeGet } from '@/app/api/admin/careers/applications/[id]/resume/route';
import { GET as documentsGet } from '@/app/api/admin/hr/employees/[id]/documents/route';
import { SmtpAdapter } from '@/lib/email/adapters/smtp';
import { submitApplication } from '@/lib/services/careers.service';
import { drainHrMail } from '@/lib/services/hr-mail';
import { createEmployee, terminateEmployee } from '@/lib/services/hr.service';
import { employeeDocument, staffWork } from '@/lib/services/hr-staff-work';
import { getSupabaseAdminClient } from '@/lib/supabase/admin-client';
import { createResumeSignedUrl, uploadResume } from '@/lib/supabase/resume-storage';
import { rawQuery } from './helpers/db';
import { createTestGroup } from './helpers/fixtures';
import { backofficeHeaders, buildRequest } from './helpers/request';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));
jest.mock('@/lib/supabase/resume-storage', () => ({
  createResumeSignedUrl: jest.fn(),
  uploadResume: jest.fn(),
}));
jest.mock('@/lib/supabase/admin-client', () => ({ getSupabaseAdminClient: jest.fn() }));

const mockTransport = jest.mocked(nodemailer.createTransport);
const mockUpload = jest.mocked(uploadResume);
const mockSignResume = jest.mocked(createResumeSignedUrl);
const smtpKeys = [
  'HR_MAIL_MODE',
  'HR_SMTP_PROVIDER_PER_HOUR',
  'HR_MAIL_PER_HOUR',
  'HR_MAIL_START_AT',
  'HR_MAIL_TEST_RECIPIENTS',
] as const;
const previousEnv = Object.fromEntries(smtpKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  jest.resetAllMocks();
  for (const key of smtpKeys) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

it('keeps concurrent authentication and transactional mail independent of saturated HR throttling', async () => {
  const sendMail = jest.fn().mockResolvedValue({ messageId: '<synthetic@example.invalid>' });
  mockTransport.mockReturnValue({ sendMail } as never);
  const address = randomUUID() + '@example.invalid';
  const start = new Date().toISOString();
  const { id } = await submitApplication({
    jobSlug: randomUUID(),
    jobTitle: 'Synthetic',
    applicantName: 'Synthetic applicant',
    applicantEmail: address,
  });
  process.env.HR_MAIL_MODE = 'off';
  expect(await drainHrMail()).toEqual({ processed: 0 });
  expect(sendMail).not.toHaveBeenCalled();

  process.env.HR_MAIL_MODE = 'staging';
  process.env.HR_MAIL_START_AT = start;
  process.env.HR_MAIL_TEST_RECIPIENTS = address;
  process.env.HR_SMTP_PROVIDER_PER_HOUR = '100';
  process.env.HR_MAIL_PER_HOUR = '12';
  await rawQuery(`INSERT INTO hr_smtp_budget(lane,next_send_at) VALUES ('hr',now()+interval '1 hour'), ('general',now()+interval '1 hour')
    ON CONFLICT (lane) DO UPDATE SET next_send_at=excluded.next_send_at`);
  const adapter = new SmtpAdapter();
  try {
    const [hr, ...reports] = await Promise.all([
      drainHrMail(),
      ...['Staff MFA', 'Member OTP', 'Transactional receipt'].map((subject) =>
        adapter.send({ to: 'synthetic@example.invalid', subject, html: '<p>Local fixture</p>' }),
      ),
    ]);
    expect(hr).toEqual({ processed: 0 });
    expect(reports.every((report) => report.success)).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(3);
    expect(await rawQuery('SELECT status,attempts FROM hr_mail_outbox WHERE application_id=$1', [id])).toEqual([
      { status: 'queued', attempts: 0 },
    ]);
  } finally {
    await rawQuery("DELETE FROM hr_smtp_budget WHERE lane IN ('hr','general')");
  }
});

it('rolls back failed CV writes, quarantines retries, and checks live HR and staff access before signing', async () => {
  const { officerId: member } = await createTestGroup('secretary', { subscribed: false });
  const { officerId: outsider } = await createTestGroup('secretary', { subscribed: false });
  const employee = await createEmployee(member, {
    firstName: 'Synthetic',
    lastName: 'Reviewer',
    email: randomUUID() + '@example.invalid',
    hireDate: '2026-01-01',
    employmentType: 'full_time',
  });
  await rawQuery("UPDATE members SET platform_role='support' WHERE id=$1", [member]);
  await rawQuery('UPDATE hr_employees SET member_id=$1 WHERE id=$2', [member, employee.id]);
  await rawQuery('INSERT INTO hr_reviewer_grants(member_id,granted_by) VALUES($1,$2)', [member, outsider]);

  const brief = {
    jobSlug: randomUUID(),
    jobTitle: 'Synthetic',
    applicantName: 'Synthetic',
    applicantEmail: randomUUID() + '@example.invalid',
  };
  mockUpload.mockRejectedValueOnce(new Error('synthetic storage error')).mockResolvedValueOnce(undefined);
  await expect(submitApplication(brief, Buffer.from('fixture'))).rejects.toMatchObject({ statusCode: 503 });
  expect(await rawQuery('SELECT id FROM job_applications WHERE job_slug=$1', [brief.jobSlug])).toEqual([]);
  const application = await submitApplication(brief, Buffer.from('fixture'));
  expect(application.resume_review_status).toBe('quarantined');
  expect(await rawQuery('SELECT kind FROM hr_mail_outbox WHERE application_id=$1', [application.id])).toEqual([
    { kind: 'application_receipt' },
  ]);

  const resume = (platformRole: 'support' | 'super_admin', userId = member) =>
    resumeGet(
      buildRequest('/api/admin/careers/applications/fixture/resume', {
        headers: backofficeHeaders({ userId, platformRole }),
      }),
      { params: Promise.resolve({ id: application.id }) },
    );
  expect((await resume('support')).status).toBe(404);
  expect(mockSignResume).not.toHaveBeenCalled();
  await rawQuery("UPDATE job_applications SET resume_review_status='cleared' WHERE id=$1", [application.id]);
  mockSignResume.mockResolvedValue('https://storage.example.invalid/resume');
  const cleared = await resume('support');
  expect(cleared.status).toBe(200);
  expect(cleared.headers.get('cache-control')).toBe('private, no-store');
  expect(mockSignResume).toHaveBeenCalledWith(application.resume_path);
  await rawQuery('DELETE FROM hr_reviewer_grants WHERE member_id=$1', [member]);
  expect((await resume('support')).status).toBe(403);
  expect((await resume('super_admin')).status).toBe(403);
  expect(mockSignResume).toHaveBeenCalledTimes(1);
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [outsider]);
  expect((await resume('super_admin', outsider)).status).toBe(200);
  await rawQuery("UPDATE members SET platform_role='member' WHERE id=$1", [outsider]);
  expect((await resume('super_admin', outsider)).status).toBe(403);
  expect(mockSignResume).toHaveBeenCalledTimes(2);

  const doc = randomUUID();
  await rawQuery(
    "INSERT INTO hr_employee_documents(id,employee_id,kind,employee_visible) VALUES($1,$2,'contract',false)",
    [doc, employee.id],
  );
  const createSignedUrl = jest
    .fn()
    .mockResolvedValue({ data: { signedUrl: 'https://storage.example.invalid/contract' }, error: null });
  jest.mocked(getSupabaseAdminClient).mockReturnValue({ storage: { from: () => ({ createSignedUrl }) } } as never);
  await expect(employeeDocument(member, doc)).rejects.toMatchObject({ statusCode: 404 });
  const denied = await documentsGet(
    buildRequest(`/api/admin/hr/employees/${employee.id}/documents?document=${doc}`, {
      headers: backofficeHeaders({ userId: member, platformRole: 'support' }),
    }),
    { params: Promise.resolve({ id: employee.id }) },
  );
  expect(denied.status).toBe(403);
  await rawQuery('UPDATE hr_employee_documents SET employee_visible=true WHERE id=$1', [doc]);
  await expect(employeeDocument(outsider, doc)).rejects.toMatchObject({ statusCode: 404 });
  expect(createSignedUrl).not.toHaveBeenCalled();
  await expect(employeeDocument(member, doc)).resolves.toEqual({ url: 'https://storage.example.invalid/contract' });
  expect(createSignedUrl).toHaveBeenCalledWith(`${employee.id}/${doc}.pdf`, 300, { download: true });
  await terminateEmployee(outsider, employee.id, { terminationDate: '2026-12-12' });
  await expect(staffWork(member)).rejects.toMatchObject({ statusCode: 403 });
  await expect(employeeDocument(member, doc)).rejects.toMatchObject({ statusCode: 404 });
  expect(createSignedUrl).toHaveBeenCalledTimes(1);
});
