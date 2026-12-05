import { withAdminDb } from '@/lib/db';
import { uploadResume, createResumeSignedUrl } from '@/lib/supabase/resume-storage';
import {
  submitApplication,
  listApplications,
  getResumeUrl,
  updateApplicationStage,
  hireApplicant,
} from '@/lib/services/careers.service';
import { classifyHrFailure } from '@/lib/services/hr-mail';
import { readCv } from '@/lib/services/careers-admission';
jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
jest.mock('@/lib/supabase/resume-storage', () => ({ uploadResume: jest.fn(), createResumeSignedUrl: jest.fn() }));
const query = jest.fn();
const data = {
  jobSlug: 'example',
  jobTitle: 'Example',
  applicantName: 'Synthetic',
  applicantEmail: 'test@example.invalid',
};
beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
  (withAdminDb as jest.Mock).mockImplementation((fn) => fn({ query }));
});
it('returns the existing application without touching storage or queuing another receipt', async () => {
  query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ id: 'existing' }] });
  expect((await submitApplication(data, Buffer.from('pdf'))).id).toBe('existing');
  expect(query).toHaveBeenCalledTimes(2);
  expect(uploadResume).not.toHaveBeenCalled();
});
it('rolls back if a supplied CV cannot be stored', async () => {
  query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 'new' }] });
  (uploadResume as jest.Mock).mockRejectedValueOnce(new Error());
  await expect(submitApplication(data, Buffer.from('pdf'))).rejects.toMatchObject({ statusCode: 503 });
  expect(query).toHaveBeenCalledTimes(3);
});
it.each([null, 'quarantined', 'rejected'])('denies CV signing before clearance (%s)', async (status) => {
  query.mockResolvedValueOnce({ rows: [{ resume_path: 'doc', resume_review_status: status }] });
  expect(await getResumeUrl('record', 'reviewer')).toBeNull();
  expect(createResumeSignedUrl).not.toHaveBeenCalled();
});
it('audits a cleared download', async () => {
  query.mockResolvedValueOnce({ rows: [{ resume_path: 'doc', resume_review_status: 'cleared' }] });
  await getResumeUrl('record', 'reviewer');
  expect(query.mock.calls[1][1][1]).toBe('job_application.cv_access');
  expect(createResumeSignedUrl).toHaveBeenCalledWith('doc');
});
it('applies role and stage filters', async () => {
  await listApplications({ jobSlug: 'example', stage: 'offer' });
  expect(query.mock.calls[0][1]).toEqual(['example', 'offer', 0]);
});
it('locks a hired application against stage changes', async () => {
  query.mockResolvedValueOnce({ rows: [{ stage: 'hired' }] });
  await expect(updateApplicationStage('actor', 'id', { stage: 'offer' })).rejects.toMatchObject({ statusCode: 409 });
});
it('requires the offer stage', async () => {
  query.mockResolvedValueOnce({ rows: [{ stage: 'interview' }] });
  await expect(
    hireApplicant('actor', 'id', {
      hireDate: '2026-01-01',
      managerId: 'manager',
      acceptanceEvidence: 'reference',
      employmentType: 'full_time',
    }),
  ).rejects.toMatchObject({ statusCode: 422 });
});
it.each([
  [{ code: 'EAUTH' }, 'failed'],
  [{ responseCode: 451 }, 'queued'],
  [{ responseCode: 550, response: '550 5.1.1 unknown recipient', command: 'RCPT TO' }, 'bounced'],
  [{ responseCode: 550, response: 'policy', command: 'RCPT TO' }, 'failed'],
  [{ code: 'ETIMEDOUT' }, 'needs_review'],
])('classifies SMTP outcomes', (error, expected) => {
  expect(classifyHrFailure(error as Parameters<typeof classifyHrFailure>[0]).status).toBe(expected);
});
it('rejects a renamed upload and accepts a PDF signature for quarantine', async () => {
  await expect(readCv(new File(['example'], 'cv.pdf'))).rejects.toThrow();
  await expect(readCv(new File(['%PDF-1.7\nbody\n%%EOF'], 'cv.pdf'))).resolves.toBeInstanceOf(Buffer);
});
