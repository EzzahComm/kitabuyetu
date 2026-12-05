export const dynamic = 'force-dynamic';
import { HrAction } from '@/lib/validators/hr-workflow';
import { applicationAction } from '@/lib/services/hr-workflow';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { getApplicationById, updateApplicationStage } from '@/lib/services/careers.service';
import { UpdateApplicationStageSchema } from '@/lib/validators/careers.schema';
import { ok, notFound } from '@/lib/utils/response';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async () => {
    const application = await getApplicationById((await params).id);
    if (!application) return notFound('Application not found');
    return ok(application);
  });
}

export function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = UpdateApplicationStageSchema.parse(await req.json());
    const application = await updateApplicationStage(ctx.userId, (await params).id, input);
    return ok(application);
  });
}

export function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withHrAccess(req, async (ctx) =>
    ok(await applicationAction(ctx.userId, (await params).id, HrAction.parse(await req.json()))),
  );
}
