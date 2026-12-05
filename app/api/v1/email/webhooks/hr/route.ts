import { recordHrDelivery, verifyHrEvent } from '@/lib/services/hr-delivery';
import { handleError } from '@/lib/utils/response';
export async function POST(req: Request) {
  if (!process.env.HR_DELIVERY_HMAC_SECRET) return new Response(null, { status: 404 });
  const length = Number(req.headers.get('content-length'));
  if (!Number.isInteger(length) || length < 1 || length > 2048) return new Response(null, { status: 413 });
  const reader = req.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > length) {
        void reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
    const event = verifyHrEvent(
      Buffer.concat(chunks).toString('utf8'),
      req.headers.get('x-hr-timestamp') ?? '',
      req.headers.get('x-hr-signature') ?? '',
    );
    await recordHrDelivery(event);
    return new Response(null, { status: 204 });
  } catch (e) {
    return e instanceof SyntaxError ? new Response(null, { status: 400 }) : handleError(e);
  }
}
