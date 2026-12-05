import { z } from 'zod/v3';
import { revalidatePath } from 'next/cache';
import { setVacancyRules } from '@/lib/services/hr-vacancies';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { workflowOverview, resumeHrRoute } from '@/lib/services/hr-workflow';
import { ok } from '@/lib/utils/response';
export function GET(req: NextRequest) {
  return withHrAccess(req, async () => ok(await workflowOverview()));
}

export function PUT(req: NextRequest) {
  return withHrAccess(req, async (ctx) => {
    const input = z
      .object({
        slug: z
          .string()
          .trim()
          .min(1)
          .max(180)
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i),
        open: z.boolean(),
        cv: z.boolean(),
        manager: z.string().uuid().nullable(),
      })
      .parse(await req.json());
    const res = await setVacancyRules(ctx.userId, input.slug, input.open, input.cv, input.manager);
    revalidatePath('/careers/' + input.slug);
    revalidatePath('/careers');
    return ok(res);
  });
}

export function POST(req: NextRequest) {
  return withHrAccess(req, async (ctx) => {
    const data = z.object({ verified: z.literal(true), route: z.enum(['careers', 'hr']) }).parse(await req.json());
    return ok(await resumeHrRoute(ctx.userId, data.route));
  });
}
