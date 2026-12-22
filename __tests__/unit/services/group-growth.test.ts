import { scanGroupGrowth } from '@/lib/services/group-growth';
import { withAdminDb } from '@/lib/db';
jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
const env = process.env,
  original = global.fetch;
const ref = 'a'.repeat(32),
  verify = jest.fn(),
  task = jest.fn(),
  query = jest.fn(),
  post = jest.fn();
beforeEach(() => {
  jest.resetAllMocks();
  process.env = {
    ...env,
    VERCEL_ENV: 'test',
    KY_GROUP_SIGNING_KEY: 'ab'.repeat(32),
    PLATFORM_CLICKUP_ENABLED: 'true',
    CLICKUP_GROUP_GROWTH: 'true',
    CLICKUP_CUSTOMER_LIST: '123',
    KY_GROUP_GROWTH_SINCE: '2026-12-01T00:00:00Z',
    KY_GROUP_REVIEW_HOOK: 'https://receiver.test/ky/group-review',
  };
  global.fetch = post;
  (withAdminDb as jest.Mock).mockImplementation((fn) => fn({ query }));
  query.mockResolvedValue({ rows: [{ ref, milestone: 'registration', name: 'never export' }] });
  task.mockResolvedValue('task1');
  post.mockImplementation(async () => Response.json({ accepted: ref + ':registration' }));
});
afterEach(() => {
  process.env = env;
  global.fetch = original;
});
const run = () => scanGroupGrowth(verify, task);
test('disabled by default', async () => {
  delete process.env.CLICKUP_GROUP_GROWTH;
  await run();
  expect(query).not.toHaveBeenCalled();
});
test('no unverified list writes', async () => {
  verify.mockRejectedValue(Error('private'));
  await expect(run()).rejects.toThrow('private');
  expect(task).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
test('no hook on duplicate or no changes', async () => {
  query.mockResolvedValue({ rows: [] });
  await run();
  expect(task).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
test('destination restricted', async () => {
  process.env.KY_GROUP_REVIEW_HOOK = 'https://example.com';
  await expect(run()).rejects.toThrow('destination');
  expect(task).not.toHaveBeenCalled();
});
test('task before hook, minimal payload and stable retry key', async () => {
  post.mockResolvedValueOnce({ ok: false });
  await expect(run()).rejects.toThrow('retry');
  expect(query).toHaveBeenCalledTimes(1);
  await run();
  expect(verify).toHaveBeenCalledWith('123', 'Customer Success');
  expect(task.mock.calls.map((c) => c[1])).toEqual(['growth:' + ref, 'growth:' + ref]);
  expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({ ref, milestone: 'registration', taskId: 'task1' });
  expect(query.mock.calls[2][1]).toEqual(['registration:accepted', 'growth:' + ref, 'task1', 'registration:pending']);
});
test('no event on failed task', async () => {
  task.mockRejectedValue(Error());
  await expect(run()).rejects.toThrow('retry');
  expect(post).not.toHaveBeenCalled();
});
test('ClickUp only when hook omitted', async () => {
  delete process.env.KY_GROUP_REVIEW_HOOK;
  await run();
  expect(task.mock.calls[0][5]).toBe('registration:local');
  expect(post).not.toHaveBeenCalled();
});

test('actual task reservation survives webhook retry without a second ClickUp POST', async () => {
  const { scanClickUp } = await import('@/lib/services/platform-clickup');
  Object.assign(process.env, {
    CLICKUP_SPACE_ID: '9',
    CLICKUP_API_TOKEN: 'test-token',
    CLICKUP_BOOTSTRAP: 'false',
    CLICKUP_SALES: 'false',
  });
  let mapping: Record<string, string> | undefined;
  query.mockImplementation(async (sql: string, args: string[]) => {
    if (sql.includes('WITH candidates'))
      return { rows: mapping?.digest === 'registration:accepted' ? [] : [{ ref, milestone: 'registration' }] };
    if (sql.startsWith('INSERT')) {
      if (mapping) return { rowCount: 0 };
      mapping = { list_id: '123' };
      return { rowCount: 1 };
    }
    if (sql.startsWith('SELECT')) return { rows: [mapping] };
    if (sql.includes('SET task_id')) Object.assign(mapping!, { task_id: args[1], digest: args[2] });
    else if (sql.includes('SET digest')) mapping!.digest = args[0];
    else throw Error(sql);
    return { rowCount: 1 };
  });
  let hooks = 0,
    creates = 0;
  post.mockImplementation(async (url: string, opts: RequestInit) => {
    if (url.includes('receiver.test'))
      return ++hooks > 1 ? Response.json({ accepted: ref + ':registration' }) : { ok: false };
    if (url.includes('space?')) return Response.json({ spaces: [{ id: '9', name: 'Kitabu Yetu', private: true }] });
    if (url.endsWith('list/123')) return Response.json({ space: { id: '9' }, name: 'Customer Success' });
    if (url.endsWith('list/123/task') && opts.method === 'POST') {
      creates++;
      return Response.json({ id: 'task1' });
    }
    throw Error('unexpected call');
  });
  await expect(scanClickUp()).rejects.toThrow('retry');
  await scanClickUp();
  await scanClickUp();
  expect(creates).toBe(1);
  expect(hooks).toBe(2);
  expect(mapping?.digest).toBe('registration:accepted');
});
test('preview cannot read groups or call the customer list', async () => {
  process.env.VERCEL_ENV = 'preview';
  await expect(run()).rejects.toThrow('synthetic');
  expect(query).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
test('reject legacy raw hook and missing key before task creation', async () => {
  process.env.KY_GROUP_REVIEW_HOOK = 'https://hooks.zapier.com/hooks/catch/123/demo/';
  await expect(run()).rejects.toThrow('destination');
  process.env.KY_GROUP_REVIEW_HOOK = 'https://receiver.test/ky/group-review';
  delete process.env.KY_GROUP_SIGNING_KEY;
  await expect(run()).rejects.toThrow('signing key');
  expect(task).not.toHaveBeenCalled();
});
test('HTTP success alone cannot advance the digest', async () => {
  post.mockResolvedValue(Response.json({ accepted: 'other' }));
  await expect(run()).rejects.toThrow('retry');
  expect(query).toHaveBeenCalledTimes(1);
});
