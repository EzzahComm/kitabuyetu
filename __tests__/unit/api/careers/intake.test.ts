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
it('keeps the suppressed and submitted responses identical', async () => {
  const res = await POST(request());
  expect(res.status).toBe(201);
  expect(submitApplication).toHaveBeenCalledWith(
    expect.objectContaining({ jobTitle: 'Authoritative vacancy' }),
    undefined,
  );
  (redis.eval as jest.Mock).mockResolvedValueOnce(0).mockResolvedValueOnce(60);
  const suppressed = await POST(request());
  expect(suppressed.status).toBe(res.status);
  expect(await suppressed.text()).toBe(await res.text());
  expect(submitApplication).toHaveBeenCalledTimes(1);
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
