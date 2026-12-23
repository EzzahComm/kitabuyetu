import { checkJobForm } from '@/lib/services/job-form';
import { noticeDeadline } from '@/lib/opportunity-review';
const source = { kind: 'api' as const, endpoint: 'https://boards-api.greenhouse.io/v1/boards/oneacrefund/jobs' };
const url = 'https://oneacrefund.org/vacancies/?gh_jid=8345942';
const job = { kind: 'job' as const, application_url: url, notice_url: url };
const original = global.fetch;
afterEach(() => {
  global.fetch = original;
});
test('only matching job URLs are eligible', async () => {
  global.fetch = jest.fn();
  expect(await checkJobForm(source, { ...job, kind: 'grant' })).toBe(false);
  expect(await checkJobForm(source, { ...job, application_url: url + '0' })).toBe(false);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(noticeDeadline({ closes_at: null })).toBe('Closing date not specified');
});
test.each([
  ['<button type="submit" aria-disabled="false">Submit application</button>', true],
  ['<button type="submit" disabled>Submit application</button>', false],
  ['Applications closed', false],
])('checks the live form %s', async (html, expected) => {
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 8345942, absolute_url: url, questions: [{}] }) })
    .mockResolvedValueOnce({ ok: true, text: async () => html });
  expect(await checkJobForm(source, job)).toBe(expected);
});
test('distinguishes removal from outages', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 503 });
  expect(await checkJobForm(source, job)).toBe(false);
  await expect(checkJobForm(source, job)).rejects.toThrow();
});
