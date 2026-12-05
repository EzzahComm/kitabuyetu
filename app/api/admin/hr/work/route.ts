import { NextRequest } from 'next/server';
import { withBackofficeAuth } from '@/lib/auth/middleware';
import { ok } from '@/lib/utils/response';
import { staffWork, employeeDocument } from '@/lib/services/hr-staff-work';
import { z } from 'zod/v3';
export function GET(req: NextRequest) {
  return withBackofficeAuth(req, async (ctx) => {
    const doc = req.nextUrl.searchParams.get('document');
    return ok(doc ? await employeeDocument(ctx.userId, z.string().uuid().parse(doc)) : await staffWork(ctx.userId));
  });
}
