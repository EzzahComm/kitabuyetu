import { encodeSignatureHeader, SIGNATURE_HEADER_NAME } from '@sanity/webhook';
import { revalidatePath, revalidateTag } from 'next/cache';
import { POST } from '@/app/api/sanity/revalidate/route';
jest.mock('next/cache', () => ({ revalidateTag: jest.fn(), revalidatePath: jest.fn() }));

const secret = 'local-test-signature-key';
const old = process.env.SANITY_REVALIDATE_SECRET;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.SANITY_REVALIDATE_SECRET = secret;
});
afterEach(() => {
  if (old === undefined) delete process.env.SANITY_REVALIDATE_SECRET;
  else process.env.SANITY_REVALIDATE_SECRET = old;
});

async function send(body: string, timestamp = Date.now(), signed = body) {
  const signature = await encodeSignatureHeader(signed, timestamp, secret);
  return POST(
    new Request('https://example.org/api/sanity/revalidate', {
      method: 'POST',
      body,
      headers: { [SIGNATURE_HEADER_NAME]: signature },
    }),
  );
}

test.each([
  ['post', '/resources'],
  ['job', '/careers'],
  ['communityEvent', '/events'],
  ['storeProduct', '/store'],
])('refresh %s', async (type, path) => {
  expect((await send(JSON.stringify({ type }))).status).toBe(200);
  expect(revalidateTag).toHaveBeenCalledWith('sanity-public-' + type, { expire: 0 });
  expect(revalidatePath).toHaveBeenCalledWith(path);
  expect(revalidatePath).toHaveBeenCalledWith(path + '/[slug]', 'page');
});
test('reject invalid signatures, stale or malformed messages and non-editorial types', async () => {
  const body = '{"type":"post"}';
  expect((await send(body, Date.now(), '{}')).status).toBe(401);
  expect((await send(body, Date.now() - 301000)).status).toBe(401);
  expect((await send('{')).status).toBe(400);
  expect((await send('{"type":"/admin"}')).status).toBe(400);
  delete process.env.SANITY_REVALIDATE_SECRET;
  expect((await send(body)).status).toBe(503);
  expect(revalidatePath).not.toHaveBeenCalled();
  expect(revalidateTag).not.toHaveBeenCalled();
});
