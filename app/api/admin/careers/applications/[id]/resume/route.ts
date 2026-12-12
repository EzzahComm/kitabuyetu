export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { getResumeUrl } from '@/lib/services/careers.service';
import { ok, notFound } from '@/lib/utils/response';

/** GET — mints a fresh five-minute signed URL, never stored, same discipline as report exports. */
export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const url = await getResumeUrl((await params).id, ctx.userId);
    if (!url) return notFound('No resume on file for this application');
    const response = ok({ url });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
