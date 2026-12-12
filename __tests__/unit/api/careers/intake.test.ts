import { NextRequest } from 'next/server';
import { POST } from '@/app/api/v1/careers/apply/route';
import { acceptingVacancy } from '@/lib/services/hr-vacancies';
import { submitApplication } from '@/lib/services/careers.service';
import { redis } from '@/lib/redis';
jest.mock('@/lib/redis', () => ({ redis: { eval: jest.fn() } }));
jest.mock('@/lib/services/hr-vacancies', () => ({ acceptingVacancy: jest.fn() }));
jest.mock('@/lib/services/careers.service', () => ({ submitApplication: jest.fn() }));
function request(file?: File) {
  const form = new FormData();
  Object.entries({
    jobSlug: 'test',
    jobTitle: 'untrusted title',
    applicantName: 'Synthetic',
    applicantEmail: 's@example.invalid',
  }).forEach(([k, v]) => form.set(k, v));
  if (file) form.set('resume', file);
  return new NextRequest('http://localhost/api/v1/careers/apply', { method: 'POST', body: form });
}
beforeEach(() => {
  jest.clearAllMocks();
  (redis.eval as jest.Mock).mockResolvedValue(0);
  (acceptingVacancy as jest.Mock).mockResolvedValue({ title: 'Authoritative vacancy', cvRequired: false });
});
it('rejects IP/global capacity before expensive work', async () => {
  (redis.eval as jest.Mock).mockResolvedValueOnce(37);
  const res = await POST(request());
  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBe('37');
  expect(acceptingVacancy).not.toHaveBeenCalled();
  expect(submitApplication).not.toHaveBeenCalled();
});
it('fails closed if Redis is unavailable', async () => {
  (redis.eval as jest.Mock).mockRejectedValueOnce(new Error());
  expect((await POST(request())).status).toBe(503);
  expect(acceptingVacancy).not.toHaveBeenCalled();
});
it('returns throttling instead of reporting an unpersisted application as submitted', async () => {
  (redis.eval as jest.Mock).mockResolvedValueOnce(0).mockResolvedValueOnce(60);
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('60');
  expect(await response.json()).toMatchObject({ success: false, code: 'INTAKE_BUSY' });
  expect(submitApplication).not.toHaveBeenCalled();
});

it('allows a corrected CV after failed validation and returns success only after saving', async () => {
  (acceptingVacancy as jest.Mock).mockResolvedValue({ title: 'Authoritative vacancy', cvRequired: true });
  (submitApplication as jest.Mock).mockResolvedValue({ id: 'stored-application' });
  expect((await POST(request(new File(['wrong'], 'cv.pdf')))).status).toBe(422);
  expect(redis.eval).toHaveBeenCalledTimes(1);
  expect(submitApplication).not.toHaveBeenCalled();

  const pdf = '%PDF-1.4\n%%EOF';
  const response = await POST(request(new File([pdf], 'cv.pdf')));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, data: { status: 'submitted' } });
  expect(submitApplication).toHaveBeenCalledWith(
    expect.objectContaining({ jobTitle: 'Authoritative vacancy' }),
    Buffer.from(pdf),
  );
});

it('reports storage failures as unavailable and allows a durable retry', async () => {
  (submitApplication as jest.Mock)
    .mockRejectedValueOnce(new Error('write failed'))
    .mockResolvedValueOnce({ id: 'stored-application' });
  const failed = await POST(request());
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({ success: false });
  expect((await POST(request())).status).toBe(201);
});
it('fails closed if the persistence result has no durable application ID', async () => {
  (submitApplication as jest.Mock).mockResolvedValueOnce(undefined);
  expect((await POST(request())).status).toBe(503);
});
it('rejects closed vacancies and required missing PDFs', async () => {
  (acceptingVacancy as jest.Mock)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ title: 'Test', cvRequired: true });
  expect((await POST(request())).status).toBe(404);
  expect((await POST(request())).status).toBe(422);
  expect(submitApplication).not.toHaveBeenCalled();
});
it('rejects a forged PDF and an oversized request before save', async () => {
  expect((await POST(request(new File(['wrong'], 'cv.pdf')))).status).toBe(422);
  const oversized = request();
  oversized.headers.set('content-length', '6000000');
  expect((await POST(oversized)).status).toBe(413);
  expect(submitApplication).not.toHaveBeenCalled();
});
