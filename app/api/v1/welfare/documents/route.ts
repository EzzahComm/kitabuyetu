import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { ok } from '@/lib/utils/response';
import { hasPermission } from '@/lib/auth/permissions';
import { ValidationError } from '@/lib/utils/errors';
import { claimDocuments, attachDocument, claimImage } from '@/lib/services/welfare-self-service';
export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const params = req.nextUrl.searchParams;
    const doc = z.string().uuid().nullable().parse(params.get('document'));
    const rows = await claimDocuments(
      auth,
      z.string().uuid().parse(params.get('claim')),
      hasPermission(auth, 'welfare.manage'),
      doc,
    );
    return doc
      ? new Response(new Uint8Array(rows[0].image), {
          headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' },
        })
      : ok(rows);
  });
}
export function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', async (auth) => {
    const size = Number(req.headers.get('content-length'));
    if (!(size > 0 && size <= 2097152 + 8192) || !req.headers.get('content-type')?.startsWith('multipart/form-data'))
      throw new ValidationError('Upload a JPEG or PNG up to 2 MB.');
    const data = await req.formData();
    const file = data.get('file');
    if (!(file instanceof File)) throw new ValidationError('Select a document.');
    return ok(await attachDocument(auth, z.string().uuid().parse(data.get('claim')), await claimImage(file)));
  });
}
