export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { updateOnboardingTask } from '@/lib/services/hr-onboarding.service';
import { UpdateOnboardingTaskSchema } from '@/lib/validators/hr-onboarding.schema';
import { ok } from '@/lib/utils/response';

export function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; taskId: string }> },
): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = UpdateOnboardingTaskSchema.parse(await req.json());
    const task = await updateOnboardingTask(ctx.userId, (await params).taskId, input, (await params).id);
    return ok(task);
  });
}
