export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { hireApplicant } from '@/lib/services/careers.service';
import { HireApplicantSchema } from '@/lib/validators/careers.schema';
import { ok } from '@/lib/utils/response';

export function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = HireApplicantSchema.parse(await req.json());
    const result = await hireApplicant(ctx.userId, (await params).id, input);
    return ok(result);
  });
}
