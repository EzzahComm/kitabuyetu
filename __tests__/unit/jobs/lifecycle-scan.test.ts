import { setTickDeadline } from '@/lib/jobs/deadline';
import { scanDuePages } from '@/lib/jobs/lifecycle-scan';
afterEach(() => setTickDeadline(null));
it.each([20, 25])('bounds scans to two pages of %i', async (size) => {
  const scan = jest.fn().mockResolvedValue({ message: 'ok', checked: size });
  expect((await scanDuePages(scan, size)).checked).toBe(size * 2);
  expect(scan).toHaveBeenCalledTimes(2);
});
it('stops on partial, disabled and time-limited scans', async () => {
  for (const checked of [undefined, 3, 20]) {
    if (checked === 20) setTickDeadline(Date.now() + 5000);
    const scan = jest.fn().mockResolvedValue({ message: 'ok', checked });
    expect((await scanDuePages(scan, 20)).checked).toBe(checked);
    expect(scan).toHaveBeenCalledTimes(1);
  }
});
