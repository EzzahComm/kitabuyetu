import { decodeSignatureHeader, isValidSignature, SIGNATURE_HEADER_NAME } from '@sanity/webhook';
import { z } from 'zod/v3';
import { capturePost } from '@/lib/services/social-editorial';

export async function POST(request: Request) {
  const secret = process.env.KY_SOCIAL_SANITY_SECRET;
  if (process.env.KY_SOCIAL_ENABLED !== 'true' || !secret) return new Response(null, { status: 404 });
  const raw = await request.text();
  if (raw.length > 2048) return new Response(null, { status: 413 });
  const signature = request.headers.get(SIGNATURE_HEADER_NAME) ?? '';
  try {
    if (
      !(await isValidSignature(raw, signature, secret)) ||
      Math.abs(Date.now() - decodeSignatureHeader(signature).timestamp) > 300000
    )
      throw Error();
  } catch {
    return new Response(null, { status: 401 });
  }
  const schema = z
    .object({
      _id: z.string().regex(/^(?!drafts\.|versions\.)[\w.-]{1,128}$/),
      _rev: z.string().regex(/^[\w-]{1,128}$/),
      _type: z.literal('post'),
    })
    .strict();
  const post = schema.safeParse(
    await Promise.resolve()
      .then(() => JSON.parse(raw))
      .catch(() => null),
  );
  if (!post.success) return new Response(null, { status: 400 });
  await capturePost(post.data._id, post.data._rev);
  return new Response(null, { status: 202 });
}
