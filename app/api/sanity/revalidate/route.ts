import { decodeSignatureHeader, isValidSignature, SIGNATURE_HEADER_NAME } from '@sanity/webhook';
import { revalidatePath, revalidateTag } from 'next/cache';

// Only fixed public paths are allowed. Invalidate the full pattern on slug
// changes so old URLs and related-article links also pick up deletions.
const paths = new Map([
  ['post', ['/resources', '/resources/[slug]']],
  ['job', ['/careers', '/careers/[slug]']],
  ['communityEvent', ['/', '/events', '/events/[slug]']],
  ['storeProduct', ['/store', '/store/[slug]']],
]);

export async function POST(request: Request) {
  const secret = process.env.SANITY_REVALIDATE_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const signature = request.headers.get(SIGNATURE_HEADER_NAME);
  if (!signature) return new Response(null, { status: 401 });
  const body = await request.text();
  if (body.length > 2048) return new Response(null, { status: 413 });
  if (
    !(await isValidSignature(body, signature, secret)) ||
    Math.abs(Date.now() - decodeSignatureHeader(signature).timestamp) > 300_000
  ) {
    return new Response(null, { status: 401 });
  }
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  const targets = paths.get(payload?.type);
  if (!targets) return new Response(null, { status: 400 });
  revalidateTag('sanity-public-' + payload.type, { expire: 0 });
  for (const path of targets) {
    if (path.includes('[slug]')) revalidatePath(path, 'page');
    else revalidatePath(path);
  }
  return Response.json({ revalidated: true });
}
