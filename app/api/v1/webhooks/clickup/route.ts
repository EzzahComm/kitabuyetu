import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';

const event = z.object({
  webhook_id: z.string(),
  event: z.literal('taskStatusUpdated'),
  task_id: z.string().regex(/^[\w-]+$/),
  history_items: z
    .array(
      z.object({
        field: z.literal('status'),
        date: z.string().regex(/^\d{13}$/),
        after: z.object({ status: z.string().min(1).max(80) }),
      }),
    )
    .min(1),
});
export async function POST(req: Request) {
  const secret = process.env.CLICKUP_WEBHOOK_SECRET;
  if (process.env.PLATFORM_CLICKUP_ENABLED !== 'true' || !secret || !process.env.CLICKUP_WEBHOOK_ID)
    return new Response(null, { status: 404 });
  const signature = req.headers.get('x-signature') ?? '';
  if (!/^[a-f0-9]{64}$/i.test(signature)) return new Response(null, { status: 401 });
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > 128 * 1024) return new Response(null, { status: 413 });
  if (!timingSafeEqual(createHmac('sha256', secret).update(raw).digest(), Buffer.from(signature, 'hex')))
    return new Response(null, { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString());
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = event.safeParse(body);
  if (parsed.success && parsed.data.webhook_id === process.env.CLICKUP_WEBHOOK_ID) {
    const latest = parsed.data.history_items.reduce((a, b) => (a.date > b.date ? a : b));
    const lists = [
      process.env.CLICKUP_CUSTOMER_LIST,
      process.env.CLICKUP_SUPPORT_LIST,
      process.env.CLICKUP_SALES_LIST,
    ].filter(Boolean);
    await withAdminDb((db) =>
      db.query(
        `UPDATE platform_clickup_tasks SET remote_status=$1,remote_changed_at=$2
 WHERE task_id=$3 AND list_id=ANY($4::text[]) AND (remote_changed_at IS NULL OR remote_changed_at<$2)`,
        [latest.after.status, latest.date, parsed.data.task_id, lists],
      ),
    );
  }
  return new Response(null, { status: 204 });
}
