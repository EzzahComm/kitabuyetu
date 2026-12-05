export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { listOnboardingTasks, addOnboardingTask } from '@/lib/services/hr-onboarding.service';
import { AddOnboardingTaskSchema } from '@/lib/validators/hr-onboarding.schema';
import { ok, created } from '@/lib/utils/response';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async () => {
    const tasks = await listOnboardingTasks((await params).id);
    return ok(tasks);
  });
}

export function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = AddOnboardingTaskSchema.parse(await req.json());
    const task = await addOnboardingTask(ctx.userId, (await params).id, input);
    return created(task);
  });
}
