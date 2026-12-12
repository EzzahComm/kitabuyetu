import axios from 'axios';
import { queryStkStatus } from '@/lib/services/daraja.service';
import { sendSingleSms, getProviderBalance } from '@/lib/services/textsms.service';

jest.mock('axios');
jest.mock('@/lib/redis', () => ({ redis: { get: jest.fn().mockResolvedValue(null), set: jest.fn() } }));
const http = jest.mocked(axios);
afterEach(() => jest.clearAllMocks());

it('keeps Daraja credentials and requests on the configured provider', async () => {
  http.get.mockResolvedValue({ data: { access_token: 'synthetic', expires_in: '3600' } });
  const post = jest.fn().mockResolvedValue({ data: { ResultCode: '0' } });
  http.create.mockReturnValue({ post } as unknown as ReturnType<typeof axios.create>);
  await queryStkStatus('synthetic');
  expect(http.get).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ maxRedirects: 0, timeout: 15000 }),
  );
  expect(http.create).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0, timeout: 30000 }));
  expect(post).toHaveBeenCalledTimes(1);
});

it('prevents redirects on SMS requests carrying API keys in bodies or queries', async () => {
  http.post.mockResolvedValue({ data: { responses: [] } });
  http.get.mockResolvedValue({ data: { 'response-code': 200, balance: '0' } });
  await sendSingleSms({ mobile: '0700000000', message: 'synthetic' });
  await getProviderBalance();
  expect(http.post).toHaveBeenCalledWith(
    expect.any(String),
    expect.anything(),
    expect.objectContaining({ maxRedirects: 0, timeout: 20000 }),
  );
  expect(http.get).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ maxRedirects: 0, timeout: 15000 }),
  );
});
