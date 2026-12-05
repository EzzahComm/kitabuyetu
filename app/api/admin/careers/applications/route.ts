export const dynamic = 'force-dynamic';
import { z } from 'zod/v3';
import { JOB_APPLICATION_STAGES } from '@/lib/validators/careers.schema';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { listApplications } from '@/lib/services/careers.service';
import { ok } from '@/lib/utils/response';

export function GET(req: NextRequest): Promise<Response> {
  return withHrAccess(req, async () => {
    const params = req.nextUrl.searchParams;
    const applications = await listApplications({
      jobSlug: params.get('jobSlug') ?? undefined,
      stage: z
        .enum(JOB_APPLICATION_STAGES)
        .optional()
        .parse(params.get('stage') ?? undefined),
      page: z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(params.get('page') ?? 1),
    });
    return ok(applications);
  });
}
