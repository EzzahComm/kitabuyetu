import { hasPermission } from '@/lib/auth/permissions';
import { schemeFilter } from '@/lib/welfare/schemes';
export const dynamic = 'force-dynamic';
import { z } from 'zod/v3';
import { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { welfareService, RecordWelfarePoolSchema } from '@/lib/services/welfare.service';
import { ok, created } from '@/lib/utils/response';

export async function GET(req: NextRequest): Promise<Response> {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
    const { searchParams } = req.nextUrl;
    const schemeId = schemeFilter.optional().parse(searchParams.get('schemeId') ?? undefined);
    const includeContributions = searchParams.get('includeContributions') === 'true';
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(1000000)
      .parse(searchParams.get('page') ?? 1);
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(searchParams.get('limit') ?? 20);

    if (!includeContributions) {
      return ok({ summary: await welfareService.getPoolSummary(ctx, schemeId) });
    }
    const [summary, contributions] = await Promise.all([
      welfareService.getPoolSummary(ctx, schemeId),
      welfareService.listPoolContributions(ctx, { page, limit, schemeId }, hasPermission(auth, 'welfare.manage')),
    ]);
    return ok({ summary, contributions });
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  return withWelfareAccess(req, 'welfare.manage', async (auth) => {
    const body = await req.json();
    const input = RecordWelfarePoolSchema.parse(body);
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
    return created(await welfareService.recordPoolContribution(ctx, input));
  });
}
